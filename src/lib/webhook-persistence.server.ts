/**
 * Server-only persistence para idempotência, rate-limit, settings e eventos
 * de webhooks — respaldados por Lovable Cloud (Postgres).
 *
 * Modo demo (`WEBHOOK_STORE_MODE=memory`) usa o buffer em memória do
 * webhook-store para testes. Em produção, tudo é persistido no Cloud e
 * consistente entre workers.
 */
import {
  checkRate as memCheckRate,
  isDuplicate as memIsDuplicate,
  markProcessed as memMarkProcessed,
  type RateResult,
} from "@/lib/webhook-store";

// Defaults (fallback quando webhook_settings não estiver acessível)
const DEFAULT_RATE_WINDOW_MS = 60_000;
const DEFAULT_RATE_MAX = 60;
const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_HMAC_ALERT_THRESHOLD = 5;
const DEFAULT_HMAC_ALERT_WINDOW_MIN = 15;
const DEFAULT_PERSIST_ERROR_THRESHOLD = 3;

const SETTINGS_ROW_ID = "00000000-0000-0000-0000-000000000001";
const SETTINGS_CACHE_TTL_MS = 30_000;

export type WebhookSettings = {
  rateMax: number;
  rateWindowMs: number;
  idempotencyTtlMs: number;
  hmacAlertThreshold: number;
  hmacAlertWindowMin: number;
  persistErrorAlertThreshold: number;
};

export const DEFAULT_SETTINGS: WebhookSettings = {
  rateMax: DEFAULT_RATE_MAX,
  rateWindowMs: DEFAULT_RATE_WINDOW_MS,
  idempotencyTtlMs: DEFAULT_IDEMPOTENCY_TTL_MS,
  hmacAlertThreshold: DEFAULT_HMAC_ALERT_THRESHOLD,
  hmacAlertWindowMin: DEFAULT_HMAC_ALERT_WINDOW_MIN,
  persistErrorAlertThreshold: DEFAULT_PERSIST_ERROR_THRESHOLD,
};

let settingsCache: { at: number; value: WebhookSettings } | null = null;

function mode(): "cloud" | "memory" {
  const m = (process.env.WEBHOOK_STORE_MODE ?? "cloud").toLowerCase();
  return m === "memory" ? "memory" : "cloud";
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export function invalidateSettingsCache(): void {
  settingsCache = null;
}

export async function getEffectiveSettings(): Promise<WebhookSettings> {
  if (mode() === "memory") return DEFAULT_SETTINGS;
  if (settingsCache && Date.now() - settingsCache.at < SETTINGS_CACHE_TTL_MS) {
    return settingsCache.value;
  }
  try {
    const db = await admin();
    const { data } = await db
      .from("webhook_settings")
      .select("*")
      .eq("id", SETTINGS_ROW_ID)
      .maybeSingle();
    const value: WebhookSettings = data
      ? {
          rateMax: data.rate_max ?? DEFAULT_RATE_MAX,
          rateWindowMs: data.rate_window_ms ?? DEFAULT_RATE_WINDOW_MS,
          idempotencyTtlMs: Number(data.idempotency_ttl_ms ?? DEFAULT_IDEMPOTENCY_TTL_MS),
          hmacAlertThreshold: data.hmac_alert_threshold ?? DEFAULT_HMAC_ALERT_THRESHOLD,
          hmacAlertWindowMin: data.hmac_alert_window_min ?? DEFAULT_HMAC_ALERT_WINDOW_MIN,
          persistErrorAlertThreshold:
            data.persist_error_alert_threshold ?? DEFAULT_PERSIST_ERROR_THRESHOLD,
        }
      : DEFAULT_SETTINGS;
    settingsCache = { at: Date.now(), value };
    return value;
  } catch (e) {
    console.warn("getEffectiveSettings fallback:", (e as Error).message);
    return DEFAULT_SETTINGS;
  }
}

export async function saveWebhookSettings(
  patch: Partial<WebhookSettings>,
  updatedBy?: string,
): Promise<WebhookSettings> {
  if (mode() === "memory") {
    settingsCache = { at: Date.now(), value: { ...DEFAULT_SETTINGS, ...patch } };
    return settingsCache.value;
  }
  const db = await admin();
  const current = await getEffectiveSettings();
  const next: WebhookSettings = { ...current, ...patch };
  await db
    .from("webhook_settings")
    .upsert(
      {
        id: SETTINGS_ROW_ID,
        rate_max: next.rateMax,
        rate_window_ms: next.rateWindowMs,
        idempotency_ttl_ms: next.idempotencyTtlMs,
        hmac_alert_threshold: next.hmacAlertThreshold,
        hmac_alert_window_min: next.hmacAlertWindowMin,
        persist_error_alert_threshold: next.persistErrorAlertThreshold,
        updated_by: updatedBy ?? null,
        updated_at: new Date().toISOString(),
        singleton: true,
      },
      { onConflict: "id" },
    );
  invalidateSettingsCache();
  return next;
}

// ---------- Idempotência ----------
export async function isDuplicateCloud(provider: string, key: string): Promise<boolean> {
  if (mode() === "memory") return memIsDuplicate(key);
  try {
    const db = await admin();
    const { data } = await db
      .from("webhook_idempotency")
      .select("id, expires_at")
      .eq("provider", provider)
      .eq("idempotency_key", key)
      .maybeSingle();
    if (!data) return false;
    if (new Date(data.expires_at).getTime() < Date.now()) return false;
    return true;
  } catch (e) {
    await logEvent({
      kind: "persist_error",
      provider,
      message: `isDuplicate: ${(e as Error).message}`,
    }).catch(() => {});
    console.warn("isDuplicateCloud fallback:", (e as Error).message);
    return memIsDuplicate(key);
  }
}

export async function markProcessedCloud(provider: string, key: string): Promise<void> {
  memMarkProcessed(key);
  if (mode() === "memory") return;
  try {
    const settings = await getEffectiveSettings();
    const db = await admin();
    await db.from("webhook_idempotency").upsert(
      {
        provider,
        idempotency_key: key,
        processed_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + settings.idempotencyTtlMs).toISOString(),
      },
      { onConflict: "provider,idempotency_key" },
    );
  } catch (e) {
    await logEvent({
      kind: "persist_error",
      provider,
      message: `markProcessed: ${(e as Error).message}`,
    }).catch(() => {});
    console.warn("markProcessedCloud fallback:", (e as Error).message);
  }
}

// ---------- Rate limit ----------
export async function checkRateCloud(provider: string, ip: string): Promise<RateResult> {
  if (mode() === "memory") return memCheckRate(provider, ip);
  try {
    const settings = await getEffectiveSettings();
    const db = await admin();
    const since = new Date(Date.now() - settings.rateWindowMs).toISOString();
    const { count } = await db
      .from("webhook_rate_limits")
      .select("id", { count: "exact", head: true })
      .eq("provider", provider)
      .eq("ip", ip)
      .gte("hit_at", since);
    const used = count ?? 0;
    if (used >= settings.rateMax) {
      const { data: oldest } = await db
        .from("webhook_rate_limits")
        .select("hit_at")
        .eq("provider", provider)
        .eq("ip", ip)
        .gte("hit_at", since)
        .order("hit_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      const oldestMs = oldest ? new Date(oldest.hit_at).getTime() : Date.now();
      return {
        allowed: false,
        remaining: 0,
        resetInMs: settings.rateWindowMs - (Date.now() - oldestMs),
      };
    }
    await db.from("webhook_rate_limits").insert({ provider, ip });
    return { allowed: true, remaining: settings.rateMax - used - 1, resetInMs: settings.rateWindowMs };
  } catch (e) {
    await logEvent({
      kind: "persist_error",
      provider,
      ip,
      message: `checkRate: ${(e as Error).message}`,
    }).catch(() => {});
    console.warn("checkRateCloud fallback:", (e as Error).message);
    return memCheckRate(provider, ip);
  }
}

// ---------- Eventos (série temporal) ----------
export type WebhookEventKind =
  | "received"
  | "processed"
  | "duplicate"
  | "rate_limited"
  | "hmac_invalid"
  | "persist_error";

export async function logEvent(input: {
  kind: WebhookEventKind;
  provider: string;
  ip?: string;
  correlationId?: string;
  message?: string;
}): Promise<void> {
  if (mode() === "memory") return;
  try {
    const db = await admin();
    await db.from("webhook_events").insert({
      kind: input.kind,
      provider: input.provider,
      ip: input.ip ?? null,
      correlation_id: input.correlationId ?? null,
      message: input.message ?? null,
    });
  } catch (e) {
    console.warn("logEvent failed:", (e as Error).message);
  }
}

// ---------- Trends (buckets por período) ----------
export type TrendBucket = { ts: string; received: number; duplicate: number; rate_limited: number; hmac_invalid: number; persist_error: number; processed: number };

export async function getWebhookTrends(opts: {
  from?: string;
  to?: string;
  provider?: string;
  bucketMinutes?: number;
} = {}): Promise<{ mode: "cloud" | "memory"; buckets: TrendBucket[] }> {
  if (mode() === "memory") return { mode: "memory", buckets: [] };
  const from = opts.from ?? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const to = opts.to ?? new Date().toISOString();
  const bucketMs = Math.max(1, opts.bucketMinutes ?? 15) * 60_000;
  try {
    const db = await admin();
    let q = db
      .from("webhook_events")
      .select("kind, occurred_at, provider")
      .gte("occurred_at", from)
      .lte("occurred_at", to)
      .order("occurred_at", { ascending: true })
      .limit(10_000);
    if (opts.provider) q = q.eq("provider", opts.provider);
    const { data } = await q;
    const buckets = new Map<number, TrendBucket>();
    for (const row of data ?? []) {
      const t = new Date(row.occurred_at).getTime();
      const bucketStart = Math.floor(t / bucketMs) * bucketMs;
      const cur =
        buckets.get(bucketStart) ??
        ({
          ts: new Date(bucketStart).toISOString(),
          received: 0, duplicate: 0, rate_limited: 0,
          hmac_invalid: 0, persist_error: 0, processed: 0,
        } as TrendBucket);
      const k = row.kind as WebhookEventKind;
      if (k in cur) (cur as unknown as Record<string, number>)[k] += 1;
      buckets.set(bucketStart, cur);
    }
    return { mode: "cloud", buckets: Array.from(buckets.values()) };
  } catch (e) {
    console.warn("getWebhookTrends failed:", (e as Error).message);
    return { mode: "cloud", buckets: [] };
  }
}

// ---------- Alertas (contagem por provider/IP em janela) ----------
export type AlertRow = { provider: string; ip: string | null; count: number };
export type AlertReport = {
  mode: "cloud" | "memory";
  windowMin: number;
  thresholds: { hmac: number; persistError: number };
  hmac: AlertRow[];
  persistError: AlertRow[];
  duplicates: AlertRow[];
};

export async function getPersistenceAlerts(opts: { windowMin?: number } = {}): Promise<AlertReport> {
  const settings = await getEffectiveSettings();
  const windowMin = opts.windowMin ?? settings.hmacAlertWindowMin;
  const base: AlertReport = {
    mode: mode(),
    windowMin,
    thresholds: {
      hmac: settings.hmacAlertThreshold,
      persistError: settings.persistErrorAlertThreshold,
    },
    hmac: [], persistError: [], duplicates: [],
  };
  if (mode() === "memory") return base;
  try {
    const db = await admin();
    const since = new Date(Date.now() - windowMin * 60_000).toISOString();
    const { data } = await db
      .from("webhook_events")
      .select("kind, provider, ip")
      .gte("occurred_at", since)
      .in("kind", ["hmac_invalid", "persist_error", "duplicate"])
      .limit(10_000);
    const agg = (kind: WebhookEventKind): AlertRow[] => {
      const m = new Map<string, AlertRow>();
      for (const r of (data ?? []).filter((x) => x.kind === kind)) {
        const k = `${r.provider}|${r.ip ?? ""}`;
        const cur = m.get(k) ?? { provider: r.provider, ip: r.ip, count: 0 };
        cur.count += 1;
        m.set(k, cur);
      }
      return Array.from(m.values()).sort((a, b) => b.count - a.count);
    };
    return {
      ...base,
      hmac: agg("hmac_invalid").filter((r) => r.count >= settings.hmacAlertThreshold),
      persistError: agg("persist_error").filter((r) => r.count >= settings.persistErrorAlertThreshold),
      duplicates: agg("duplicate"),
    };
  } catch (e) {
    console.warn("getPersistenceAlerts failed:", (e as Error).message);
    return base;
  }
}

// ---------- Cloud status ----------
export type CloudStatus = {
  storeMode: "cloud" | "memory";
  isCloud: boolean;
  windowMin: number;
  eventsByKind: Array<{ kind: WebhookEventKind; count: number }>;
  recentPersistErrors: Array<{ occurred_at: string; provider: string; ip: string | null; message: string | null }>;
  totalEvents: number;
  checkedAt: string;
};

export async function getCloudStatus(opts: { windowMin?: number } = {}): Promise<CloudStatus> {
  const windowMin = opts.windowMin ?? 60;
  const now = new Date().toISOString();
  const storeMode = mode();
  if (storeMode === "memory") {
    return {
      storeMode, isCloud: false, windowMin,
      eventsByKind: [], recentPersistErrors: [], totalEvents: 0, checkedAt: now,
    };
  }
  try {
    const db = await admin();
    const since = new Date(Date.now() - windowMin * 60_000).toISOString();
    const { data } = await db
      .from("webhook_events")
      .select("kind")
      .gte("occurred_at", since)
      .limit(20_000);
    const counts = new Map<string, number>();
    for (const r of data ?? []) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
    const { data: errs } = await db
      .from("webhook_events")
      .select("occurred_at, provider, ip, message")
      .eq("kind", "persist_error")
      .order("occurred_at", { ascending: false })
      .limit(20);
    return {
      storeMode, isCloud: true, windowMin,
      eventsByKind: Array.from(counts, ([kind, count]) => ({ kind: kind as WebhookEventKind, count }))
        .sort((a, b) => b.count - a.count),
      recentPersistErrors: errs ?? [],
      totalEvents: (data ?? []).length,
      checkedAt: now,
    };
  } catch (e) {
    console.warn("getCloudStatus failed:", (e as Error).message);
    return {
      storeMode, isCloud: true, windowMin,
      eventsByKind: [], recentPersistErrors: [], totalEvents: 0, checkedAt: now,
    };
  }
}

export async function getWebhookStorageSnapshot(opts: {
  from?: string;
  to?: string;
  provider?: string;
} = {}): Promise<{
  mode: "cloud" | "memory";
  idempotency: { total: number; byProvider: Array<{ provider: string; count: number }>; recent: Array<{ provider: string; idempotency_key: string; processed_at: string; expires_at: string }> };
  rateLimits: { total: number; byProviderIp: Array<{ provider: string; ip: string; count: number }>; recent: Array<{ provider: string; ip: string; hit_at: string }> };
}> {
  const m = mode();
  if (m === "memory") {
    return {
      mode: "memory",
      idempotency: { total: 0, byProvider: [], recent: [] },
      rateLimits: { total: 0, byProviderIp: [], recent: [] },
    };
  }
  const db = await admin();
  const from = opts.from ?? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const to = opts.to ?? new Date().toISOString();

  let idemQ = db
    .from("webhook_idempotency")
    .select("provider, idempotency_key, processed_at, expires_at", { count: "exact" })
    .gte("processed_at", from).lte("processed_at", to)
    .order("processed_at", { ascending: false }).limit(50);
  if (opts.provider) idemQ = idemQ.eq("provider", opts.provider);
  const { data: idemRows, count: idemCount } = await idemQ;

  let rlQ = db
    .from("webhook_rate_limits")
    .select("provider, ip, hit_at", { count: "exact" })
    .gte("hit_at", from).lte("hit_at", to)
    .order("hit_at", { ascending: false }).limit(100);
  if (opts.provider) rlQ = rlQ.eq("provider", opts.provider);
  const { data: rlRows, count: rlCount } = await rlQ;

  const byProvider = new Map<string, number>();
  for (const r of idemRows ?? []) byProvider.set(r.provider, (byProvider.get(r.provider) ?? 0) + 1);

  const byPI = new Map<string, { provider: string; ip: string; count: number }>();
  for (const r of rlRows ?? []) {
    const k = `${r.provider}|${r.ip}`;
    const cur = byPI.get(k);
    if (cur) cur.count++;
    else byPI.set(k, { provider: r.provider, ip: r.ip, count: 1 });
  }

  return {
    mode: "cloud",
    idempotency: {
      total: idemCount ?? 0,
      byProvider: Array.from(byProvider, ([provider, count]) => ({ provider, count })).sort((a, b) => b.count - a.count),
      recent: (idemRows ?? []).slice(0, 20),
    },
    rateLimits: {
      total: rlCount ?? 0,
      byProviderIp: Array.from(byPI.values()).sort((a, b) => b.count - a.count).slice(0, 20),
      recent: (rlRows ?? []).slice(0, 20),
    },
  };
}

export const __webhookPersistenceForTests = {
  DEFAULT_SETTINGS,
};
