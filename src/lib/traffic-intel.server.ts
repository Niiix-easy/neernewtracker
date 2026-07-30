/**
 * Pipeline server-side dos módulos 1–4:
 *   Event Engine → Visitor Identity → Fraud Shield → Visitor Score.
 *
 * Executa apenas no servidor (service_role). As tabelas são fechadas por RLS
 * para leitura admin; nenhuma escrita anônima é possível via Data API.
 */
import { normalizeEvent, type NormalizedEvent, type RawEvent } from "./event-engine";
import {
  extractIdentityClaims,
  parseDevice,
  pickCanonicalKey,
  resolveSessionKey,
  sha256,
  type IdentityClaim,
} from "./visitor-identity";
import { evaluateFraud } from "./fraud-shield";
import { computeVisitorScore } from "./visitor-score";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type IngestContext = {
  ua: string | null;
  ip: string | null;
  headers: Record<string, string | null | undefined>;
  asnOrg?: string | null;
  country?: string | null;
};

export type IngestResult = {
  ok: boolean;
  duplicated: boolean;
  visitorId: string | null;
  sessionId: string | null;
  score: number | null;
  trustScore: number | null;
  error?: string;
};

async function resolveVisitor(
  db: any,
  claims: IdentityClaim[],
  ev: NormalizedEvent,
): Promise<{ id: string; row: any } | null> {
  const canonical = pickCanonicalKey(claims);
  if (!canonical) return null;

  // 1) tenta achar por qualquer identidade conhecida
  if (claims.length) {
    const { data: found } = await db
      .from("visitor_identities")
      .select("visitor_id")
      .in(
        "value",
        claims.map((c) => c.value),
      )
      .limit(1);
    const existingId = found?.[0]?.visitor_id as string | undefined;
    if (existingId) {
      const { data: row } = await db.from("visitors").select("*").eq("id", existingId).maybeSingle();
      if (row) return { id: existingId, row };
    }
  }

  // 2) upsert pelo visitor_key canônico
  const { data: upserted, error } = await db
    .from("visitors")
    .upsert(
      {
        visitor_key: canonical,
        pixel_key: ev.pixel_key,
        first_source: ev.source,
        last_source: ev.source,
      },
      { onConflict: "visitor_key" },
    )
    .select("*")
    .maybeSingle();
  if (error || !upserted) return null;
  return { id: upserted.id as string, row: upserted };
}

async function linkIdentities(db: any, visitorId: string, claims: IdentityClaim[]) {
  if (!claims.length) return;
  await db.from("visitor_identities").upsert(
    claims.map((c) => ({
      visitor_id: visitorId,
      kind: c.kind,
      value: c.value,
      source: c.source ?? null,
    })),
    { onConflict: "kind,value", ignoreDuplicates: true },
  );
}

/** Executa o pipeline completo para um payload cru já validado. */
export async function ingestNormalizedEvent(
  db: any,
  raw: RawEvent,
  ctx: IngestContext,
): Promise<IngestResult> {
  const ev = normalizeEvent(raw);

  const claims = extractIdentityClaims({
    vid: ev.vid,
    identity: raw.identity as Record<string, unknown> | undefined,
    clickIds: ev.click_ids,
  });

  const visitor = await resolveVisitor(db, claims, ev);
  if (!visitor) {
    return {
      ok: false,
      duplicated: false,
      visitorId: null,
      sessionId: null,
      score: null,
      trustScore: null,
      error: "no_identity",
    };
  }
  await linkIdentities(db, visitor.id, claims);

  // ---- device ----
  const device = parseDevice({ ua: ctx.ua, device: raw.device as Record<string, unknown> });
  await db.from("visitor_devices").upsert(
    {
      visitor_id: visitor.id,
      device_hash: device.device_hash,
      ua: device.ua,
      browser: device.browser,
      os: device.os,
      device_type: device.device_type,
      screen: device.screen,
      timezone: device.timezone,
      language: device.language,
      last_seen_at: ev.occurred_at,
    },
    { onConflict: "visitor_id,device_hash" },
  );

  // ---- session ----
  const { data: lastSession } = await db
    .from("visitor_sessions")
    .select("id,session_key,last_event_at,events_count,pages_count,max_scroll_pct,started_at")
    .eq("visitor_id", visitor.id)
    .order("last_event_at", { ascending: false })
    .limit(1);
  const prev = lastSession?.[0];

  const { sessionKey } = resolveSessionKey({
    visitorKey: visitor.row.visitor_key,
    sid: ev.sid,
    occurredAt: ev.occurred_at,
    lastEventAt: prev?.last_event_at ?? null,
    currentSessionKey: prev?.session_key ?? null,
  });

  const reuse = prev && prev.session_key === sessionKey ? prev : null;
  const scrollPct = Number((ev.behavior as any)?.scrollPct ?? 0) || 0;
  const isPage = ev.event_category === "page";

  const { data: session } = await db
    .from("visitor_sessions")
    .upsert(
      {
        visitor_id: visitor.id,
        session_key: sessionKey,
        pixel_key: ev.pixel_key,
        source: reuse?.source ?? ev.source,
        medium: ev.medium,
        campaign: ev.campaign,
        landing_url: reuse ? undefined : ev.url,
        referrer: reuse ? undefined : ev.referrer,
        ip_hash: ctx.ip ? sha256(ctx.ip).slice(0, 32) : null,
        ua: device.ua,
        country: ctx.country ?? null,
        started_at: reuse?.started_at ?? ev.occurred_at,
        last_event_at: ev.occurred_at,
        events_count: (reuse?.events_count ?? 0) + 1,
        pages_count: (reuse?.pages_count ?? 0) + (isPage ? 1 : 0),
        max_scroll_pct: Math.max(reuse?.max_scroll_pct ?? 0, scrollPct),
        duration_ms: reuse
          ? Math.max(0, new Date(ev.occurred_at).getTime() - new Date(reuse.started_at).getTime())
          : 0,
      },
      { onConflict: "session_key" },
    )
    .select("id,duration_ms,pages_count")
    .maybeSingle();

  // ---- event (dedupe) ----
  const { error: evError } = await db.from("tracking_events").upsert(
    {
      visitor_id: visitor.id,
      session_id: session?.id ?? null,
      pixel_key: ev.pixel_key,
      event_name: ev.event_name,
      event_category: ev.event_category,
      source: ev.source,
      medium: ev.medium,
      campaign: ev.campaign,
      content: ev.content,
      term: ev.term,
      click_ids: ev.click_ids,
      url: ev.url,
      page_path: ev.page_path,
      referrer: ev.referrer,
      value: ev.value,
      currency: ev.currency,
      props: ev.props,
      behavior: ev.behavior,
      ingest_source: ev.ingest_source,
      dedupe_key: ev.dedupe_key,
      occurred_at: ev.occurred_at,
    },
    { onConflict: "dedupe_key", ignoreDuplicates: true },
  );

  // ---- fraud shield ----
  const behavior = (ev.behavior ?? {}) as Record<string, unknown>;
  const { signals, state } = evaluateFraud({
    ua: ctx.ua,
    headers: ctx.headers,
    asnOrg: ctx.asnOrg ?? null,
    behavior: {
      mouseMoves: Number(behavior.mouseMoves ?? 0) || 0,
      clicks: Number(behavior.clicks ?? 0) || 0,
      scrollPct,
      dwellMs: Number(behavior.dwellMs ?? 0) || 0,
      pageCount: session?.pages_count ?? 1,
      intervalsMs: Array.isArray(behavior.intervalsMs)
        ? (behavior.intervalsMs as number[]).slice(0, 50)
        : undefined,
      webdriver: behavior.webdriver === true,
    },
  });

  if (signals.length) {
    await db.from("fraud_signals").insert(
      signals.map((s) => ({
        visitor_id: visitor.id,
        session_id: session?.id ?? null,
        signal_type: s.signal_type,
        severity: s.severity,
        detail: s.detail,
      })),
    );
  }
  await db.from("visitor_fraud_state").upsert(
    {
      visitor_id: visitor.id,
      is_bot: state.is_bot,
      is_vpn: state.is_vpn,
      is_datacenter: state.is_datacenter,
      is_automated: state.is_automated,
      trust_score: state.trust_score,
      risk_level: state.risk_level,
      reasons: state.reasons,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "visitor_id" },
  );

  // ---- agregados do visitante ----
  const totalTimeMs = (Number(visitor.row.total_time_ms) || 0) + (reuse ? 0 : 0) +
    (session?.duration_ms ? Math.max(0, session.duration_ms - (reuse?.duration_ms ?? 0)) : 0);
  const sessionsCount = (Number(visitor.row.sessions_count) || 0) + (reuse ? 0 : 1);
  const eventsCount = (Number(visitor.row.events_count) || 0) + 1;
  const maxScroll = Math.max(Number(visitor.row.max_scroll_pct) || 0, scrollPct);

  const identityRecord = (raw.identity ?? {}) as Record<string, unknown>;
  await db
    .from("visitors")
    .update({
      last_source: ev.source,
      last_seen_at: ev.occurred_at,
      sessions_count: sessionsCount,
      events_count: eventsCount,
      total_time_ms: totalTimeMs,
      max_scroll_pct: maxScroll,
      pixel_id: typeof identityRecord.pixel_id === "string" ? identityRecord.pixel_id : visitor.row.pixel_id,
      media_ids: { ...(visitor.row.media_ids ?? {}), ...ev.click_ids },
    })
    .eq("id", visitor.id);

  // ---- visitor score ----
  const hasIdentity = claims.some((c) => c.kind === "email" || c.kind === "phone");
  const { score, tier, breakdown } = computeVisitorScore({
    totalTimeMs,
    maxScrollPct: maxScroll,
    sessionsCount,
    eventsCount,
    pagesCount: session?.pages_count ?? 1,
    source: ev.source,
    hoursSinceLastSeen: 0,
    hasIntentEvent: ev.event_category === "intent",
    hasCommerceEvent: ev.event_category === "commerce",
    hasIdentity,
    trustScore: state.trust_score,
  });

  await db.from("visitor_scores").upsert(
    {
      visitor_id: visitor.id,
      score,
      tier,
      breakdown,
      computed_at: new Date().toISOString(),
    },
    { onConflict: "visitor_id" },
  );

  return {
    ok: !evError,
    duplicated: false,
    visitorId: visitor.id,
    sessionId: session?.id ?? null,
    score,
    trustScore: state.trust_score,
    error: evError?.message,
  };
}
