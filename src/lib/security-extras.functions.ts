/**
 * MÓDULO INDEPENDENTE — Extras de segurança:
 * 1) painel de entregas de notificação (Slack/webhook/interno) por correlation id
 *    com reenvio manual;
 * 2) controle de linha de base por execução do scan;
 * 3) export consolidado paginado (diff + decisões + rationale + notas);
 * 4) notas adicionais por internal_id.
 *
 * Fail-closed: somente admin. Toda ação registra correlation id na auditoria.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import {
  buildSecurityAuditRecord,
  buildSecurityCorrelationId,
  type SecurityAuditAction,
} from "@/lib/security-action-audit";
import {
  groupDeliveries,
  nextAttemptNumber,
  type DeliveryRow,
} from "@/lib/security-notify-deliveries";
import {
  DEFAULT_BASELINE,
  recomputeNewFindings,
  resolveBaselineRun,
  validateBaselineRef,
  describeBaseline,
  type BaselineRef,
} from "@/lib/security-baseline-ref";
import { diffRuns, normalizeSnapshot, type ScanRunRow } from "@/lib/security-scan-history";
import {
  buildConsolidated,
  buildConsolidatedCsv,
  buildConsolidatedJson,
  consolidatedFileName,
  paginateConsolidated,
  type DecisionRef,
} from "@/lib/security-consolidated-export";
import { sanitizeNote, validateNote } from "@/lib/security-decision-notes";
import { NOTIFY_RETRY, planAutoRetries, summarizeRetryPlan } from "@/lib/security-notify-retry";
import {
  groupDeadLetters,
  summarizeDeadLetters,
  type DeadLetterRow,
} from "@/lib/security-dead-letters";
import {
  buildDeadLetterRows,
  deadLettersToCsv,
  deadLettersToJson,
  filterDeadLetterGroups,
  paginateDeadLetters,
  selectDeadLettersForReplay,
  type DeadLetterFilter,
} from "@/lib/security-dead-letter-export";
import {
  buildAck,
  clampAckMinutes,
  describeAck,
  healthSignature,
  type HealthAck,
} from "@/lib/security-health-ack";
import {
  DEFAULT_SECURITY_RETENTION,
  normalizeRetention,
  retentionCutoffs,
  summarizePurge,
  type PurgeResult,
} from "@/lib/security-retention";


/* eslint-disable @typescript-eslint/no-explicit-any */

async function audit(
  supabase: any,
  input: {
    action: SecurityAuditAction;
    correlationId: string;
    internalIds: string[];
    details: string;
    actorId: string;
    actorEmail?: string | null;
    extra?: Record<string, unknown>;
  },
) {
  try {
    await supabase.from("admin_sensitive_audit").insert(buildSecurityAuditRecord(input));
  } catch {
    /* auditoria nunca bloqueia */
  }
}

/* ------------------------------------------------------------------ */
/* 1) Entregas de notificação                                          */
/* ------------------------------------------------------------------ */

export const listNotifyDeliveries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(500).default(200),
        correlationId: z.string().max(160).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = (context.supabase as any)
      .from("security_notify_deliveries")
      .select(
        "id,correlation_id,kind,channel,status,attempt,http_status,error,target,internal_ids,replay_of,created_at",
      )
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.correlationId) q = q.eq("correlation_id", data.correlationId);
    const { data: rows, error } = await q;
    if (error) return { groups: [], rows: [], error: error.message };
    const list = (rows ?? []) as DeliveryRow[];
    return { groups: groupDeliveries(list), rows: list, error: null as string | null };
  });

async function sendToChannel(
  supabase: any,
  channel: string,
  payload: any,
): Promise<{ ok: boolean; httpStatus?: number | null; error?: string | null; target?: string | null }> {
  if (channel === "slack") {
    const url = process.env.SECURITY_SLACK_WEBHOOK_URL;
    if (!url) return { ok: false, error: "SECURITY_SLACK_WEBHOOK_URL ausente" };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload?.slack ?? payload ?? {}),
      });
      return { ok: res.ok, httpStatus: res.status, target: "slack", error: res.ok ? null : `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "erro de rede", target: "slack" };
    }
  }

  if (channel === "webhook") {
    const { data: cfg } = await supabase
      .from("security_scan_schedule")
      .select("webhook_url")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    const url = cfg?.webhook_url;
    if (!url) return { ok: false, error: "webhook_url não configurada" };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload?.webhook ?? payload ?? {}),
      });
      return { ok: res.ok, httpStatus: res.status, target: url, error: res.ok ? null : `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "erro de rede", target: url };
    }
  }

  if (channel === "internal") {
    try {
      const { data: admins } = await supabase.from("user_roles").select("user_id").eq("role", "admin");
      const list = (admins ?? []) as Array<{ user_id: string }>;
      if (!list.length) return { ok: false, error: "nenhum admin para notificar" };
      const body = payload?.internal ?? payload ?? {};
      await supabase.from("app_notification_queue").insert(
        list.map((a) => ({
          user_id: a.user_id,
          kind: "security_retry",
          sender: "security-scan",
          subject: body.subject ?? "[Segurança] Reenvio de notificação",
          body: body.text ?? JSON.stringify(body),
          correlation_id: body.correlation_id ?? null,
          payload: body as any,
          status: "pending",
        })),
      );
      return { ok: true, target: `interno:${list.length}` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "erro interno" };
    }
  }

  return { ok: false, error: `canal desconhecido: ${channel}` };
}

export const retryNotifyDelivery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);

    const { data: original, error } = await (context.supabase as any)
      .from("security_notify_deliveries")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (error || !original) throw new Error(error?.message ?? "Entrega não encontrada.");

    const { data: siblings } = await (context.supabase as any)
      .from("security_notify_deliveries")
      .select("channel,attempt")
      .eq("correlation_id", original.correlation_id);

    const attempt = nextAttemptNumber((siblings ?? []) as DeliveryRow[], original.channel);
    const result = await sendToChannel(context.supabase, original.channel, original.payload);

    const { data: inserted } = await (context.supabase as any)
      .from("security_notify_deliveries")
      .insert({
        correlation_id: original.correlation_id,
        kind: original.kind,
        channel: original.channel,
        status: result.ok ? "sent" : "failed",
        attempt,
        http_status: result.httpStatus ?? null,
        error: result.error ?? null,
        target: result.target ?? original.target ?? null,
        internal_ids: original.internal_ids ?? [],
        payload: original.payload ?? {},
        replay_of: original.id,
        actor_id: context.userId,
      })
      .select("id")
      .maybeSingle();

    await audit(context.supabase, {
      action: "notify_retried",
      correlationId: original.correlation_id,
      internalIds: (original.internal_ids ?? []) as string[],
      details: `Reenvio manual da notificação (${original.channel}) — tentativa ${attempt}: ${result.ok ? "enviada" : `falha (${result.error})`}.`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { replay_of: original.id, new_id: inserted?.id ?? null },
    });

    return { ok: result.ok, attempt, error: result.error ?? null, correlationId: original.correlation_id };
  });

/* ------------------------------------------------------------------ */
/* 2) Linha de base                                                    */
/* ------------------------------------------------------------------ */

async function loadRuns(supabase: any, limit = 100): Promise<ScanRunRow[]> {
  const { data } = await supabase
    .from("security_scan_runs")
    .select(
      "id,correlation_id,source,status,started_at,finished_at,total_findings,remaining_findings,accepted_findings,snapshot,notes",
    )
    .order("started_at", { ascending: false })
    .limit(limit);
  return (data ?? []) as ScanRunRow[];
}

async function loadBaselineRef(supabase: any): Promise<BaselineRef & { id?: string }> {
  const { data } = await supabase
    .from("security_baseline_ref")
    .select("*")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return { ...DEFAULT_BASELINE, ...(data ?? {}) } as any;
}

export const getBaselineRef = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({}).passthrough().parse(d ?? {}))
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const [ref, runs] = await Promise.all([loadBaselineRef(context.supabase), loadRuns(context.supabase, 50)]);
    const baselineRun = resolveBaselineRun(runs, ref);
    return {
      ref,
      runs: runs.map((r) => ({
        id: r.id,
        correlation_id: r.correlation_id,
        started_at: r.started_at,
        source: r.source,
        remaining_findings: r.remaining_findings,
        total_findings: r.total_findings,
      })),
      description: describeBaseline(ref, baselineRun),
    };
  });

export const saveBaselineRef = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        mode: z.enum(["latest", "run", "manual_list"]),
        run_id: z.string().uuid().nullable().optional(),
        correlation_id: z.string().max(160).nullable().optional(),
        note: z.string().max(400).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const errors = validateBaselineRef(data as BaselineRef);
    if (errors.length) throw new Error(errors.join(" "));

    const current = await loadBaselineRef(context.supabase);
    const payload = {
      mode: data.mode,
      run_id: data.run_id ?? null,
      correlation_id: data.correlation_id ?? null,
      note: data.note ?? null,
      updated_by: context.userId,
    };
    const { error } = (current as any).id
      ? await (context.supabase as any).from("security_baseline_ref").update(payload).eq("id", (current as any).id)
      : await (context.supabase as any).from("security_baseline_ref").insert(payload);
    if (error) throw new Error(error.message);

    const correlationId = buildSecurityCorrelationId("secbase");
    await audit(context.supabase, {
      action: "baseline_recorded",
      correlationId,
      internalIds: [],
      details: `Linha de base definida: modo ${data.mode}${data.correlation_id ? ` (${data.correlation_id})` : ""}.`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
    });

    return { ok: true, correlationId };
  });

/** Recalcula quais achados são novos contra a linha de base escolhida. */
export const recomputeAgainstBaseline = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ currentRunId: z.string().uuid().nullable().optional() }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const [ref, runs] = await Promise.all([loadBaselineRef(context.supabase), loadRuns(context.supabase, 100)]);
    const current = data.currentRunId ? runs.find((r) => r.id === data.currentRunId) : runs[0];
    const baseline = resolveBaselineRun(runs, ref, current?.id ?? null);

    let manualIds: string[] = [];
    if (ref.mode === "manual_list") {
      const { data: rows } = await (context.supabase as any)
        .from("security_finding_baseline")
        .select("internal_id");
      manualIds = ((rows ?? []) as Array<{ internal_id: string }>).map((r) => r.internal_id);
    }

    const news = recomputeNewFindings({
      current: current?.snapshot ?? [],
      baseline: baseline?.snapshot ?? [],
      manualIds,
    });

    return {
      description: describeBaseline(ref, baseline),
      baseline: baseline
        ? { id: baseline.id, correlation_id: baseline.correlation_id, started_at: baseline.started_at }
        : null,
      current: current ? { id: current.id, correlation_id: current.correlation_id, started_at: current.started_at } : null,
      newFindings: news,
      currentCount: normalizeSnapshot(current?.snapshot ?? []).length,
    };
  });

/* ------------------------------------------------------------------ */
/* 3) Notas adicionais por internal_id                                 */
/* ------------------------------------------------------------------ */

export const saveDecisionNotes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        items: z
          .array(
            z.object({
              scanner_name: z.string().max(60).default("agent_security"),
              internal_id: z.string().min(1).max(160),
              note: z.string().max(4000),
            }),
          )
          .min(1)
          .max(200),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const now = new Date().toISOString();
    const correlationId = buildSecurityCorrelationId("secnote");
    let saved = 0;
    const failures: Array<{ internal_id: string; error: string }> = [];

    for (const item of data.items) {
      const invalid = validateNote(item.note);
      if (invalid) {
        failures.push({ internal_id: item.internal_id, error: invalid });
        continue;
      }
      const { error } = await (context.supabase as any)
        .from("security_exceptions")
        .update({ notes: sanitizeNote(item.note), notes_updated_by: context.userId, notes_updated_at: now })
        .eq("scanner_name", item.scanner_name)
        .eq("internal_id", item.internal_id);
      if (error) failures.push({ internal_id: item.internal_id, error: error.message });
      else saved += 1;
    }

    await audit(context.supabase, {
      action: "finding_accepted",
      correlationId,
      internalIds: data.items.map((i) => i.internal_id),
      details: `Notas adicionais atualizadas para ${saved} internal_id(s).`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { failures },
    });

    return { saved, failures, correlationId };
  });

/* ------------------------------------------------------------------ */
/* 4) Export consolidado paginado                                      */
/* ------------------------------------------------------------------ */

export const exportConsolidatedPage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        format: z.enum(["csv", "json"]).default("csv"),
        page: z.number().int().min(1).max(10000).default(1),
        pageSize: z.number().int().min(1).max(1000).default(200),
        from: z.string().max(40).nullable().optional(),
        to: z.string().max(40).nullable().optional(),
        includeUnchanged: z.boolean().default(false),
        beforeRunId: z.string().uuid().nullable().optional(),
        afterRunId: z.string().uuid().nullable().optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);

    const [ref, runs] = await Promise.all([loadBaselineRef(context.supabase), loadRuns(context.supabase, 100)]);
    const after = data.afterRunId ? runs.find((r) => r.id === data.afterRunId) : runs[0];
    const before = data.beforeRunId
      ? (runs.find((r) => r.id === data.beforeRunId) ?? null)
      : resolveBaselineRun(runs, ref, after?.id ?? null);

    const diff = diffRuns(before?.snapshot ?? [], after?.snapshot ?? []);

    const { data: exRows } = await (context.supabase as any)
      .from("security_exceptions")
      .select("scanner_name,internal_id,rationale,notes,active,decided_by,decided_at");

    const decisions: DecisionRef[] = ((exRows ?? []) as any[]).map((r) => ({
      internal_id: r.internal_id,
      scanner_name: r.scanner_name,
      decision: r.active ? "accepted" : "revoked",
      rationale: r.rationale ?? "",
      note: r.notes ?? "",
      decided_by: r.decided_by ?? "",
      decided_at: r.decided_at ?? null,
    }));

    const period = { from: data.from ?? null, to: data.to ?? null };
    const rows = buildConsolidated({
      diff,
      decisions,
      period,
      includeUnchanged: data.includeUnchanged,
    });
    const page = paginateConsolidated(rows, data.page, data.pageSize);
    const correlationId = buildSecurityCorrelationId("seccons");

    const content =
      data.format === "csv"
        ? buildConsolidatedCsv(page)
        : JSON.stringify(
            buildConsolidatedJson(page, {
              period,
              correlationId,
              baseline: before?.correlation_id ?? null,
            }),
            null,
            2,
          );

    if (page.page === 1) {
      await audit(context.supabase, {
        action: "diff_exported",
        correlationId,
        internalIds: [],
        details: `Export consolidado (${data.format}) do período ${period.from ?? "início"} → ${period.to ?? "hoje"}: ${page.totalRows} linha(s) em ${page.totalPages} página(s).`,
        actorId: context.userId,
        actorEmail: (context.claims as any)?.email ?? null,
        extra: { baseline: before?.correlation_id ?? null, after: after?.correlation_id ?? null },
      });
    }

    return {
      correlationId,
      content,
      fileName: consolidatedFileName(period, data.format),
      page: page.page,
      totalPages: page.totalPages,
      totalRows: page.totalRows,
      hasMore: page.hasMore,
      baseline: before?.correlation_id ?? null,
      after: after?.correlation_id ?? null,
    };
  });

/* ------------------------------------------------------------------ */
/* 5) Reenvio automático com backoff exponencial                       */
/* ------------------------------------------------------------------ */

/** Prévia do plano de reenvio automático (sem enviar nada). */
export const previewAutoRetries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ limit: z.number().int().min(1).max(500).default(200) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: rows } = await (context.supabase as any)
      .from("security_notify_deliveries")
      .select("id,correlation_id,kind,channel,status,attempt,http_status,error,target,internal_ids,replay_of,created_at")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    const plan = planAutoRetries((rows ?? []) as DeliveryRow[]);
    return { plan, summary: summarizeRetryPlan(plan) };
  });

/**
 * Processa as entregas elegíveis: reenvia as que já venceram o backoff e
 * marca como dead-letter as que atingiram o limite de tentativas.
 */
export const processAutoRetries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(500).default(200),
        maxSends: z.number().int().min(1).max(50).default(10),
        correlationId: z.string().max(160).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const sb = context.supabase as any;

    let q = sb
      .from("security_notify_deliveries")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.correlationId) q = q.eq("correlation_id", data.correlationId);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    const all = (rows ?? []) as any[];
    const plan = planAutoRetries(all as DeliveryRow[]);
    const byId = new Map(all.map((r) => [r.id, r]));

    let sent = 0;
    let failed = 0;
    let deadLettered = 0;
    const results: Array<{ id: string; channel: string; attempt: number; outcome: string; error?: string | null }> = [];

    for (const candidate of plan) {
      const original = byId.get(candidate.id);
      if (!original) continue;

      if (candidate.exhausted) {
        await sb.from("security_notify_deliveries").insert({
          correlation_id: original.correlation_id,
          kind: original.kind,
          channel: original.channel,
          status: "dead_letter",
          attempt: candidate.attempt,
          error: `limite de ${NOTIFY_RETRY.maxAttempts} tentativas atingido`,
          target: original.target ?? null,
          internal_ids: original.internal_ids ?? [],
          payload: original.payload ?? {},
          replay_of: original.id,
          actor_id: context.userId,
        });
        deadLettered += 1;
        results.push({ id: original.id, channel: original.channel, attempt: candidate.attempt, outcome: "dead_letter" });
        continue;
      }

      if (!candidate.due) continue;
      if (sent + failed >= data.maxSends) break;

      const result = await sendToChannel(sb, original.channel, original.payload);
      await sb.from("security_notify_deliveries").insert({
        correlation_id: original.correlation_id,
        kind: original.kind,
        channel: original.channel,
        status: result.ok ? "sent" : "failed",
        attempt: candidate.nextAttempt,
        http_status: result.httpStatus ?? null,
        error: result.error ?? null,
        target: result.target ?? original.target ?? null,
        internal_ids: original.internal_ids ?? [],
        payload: original.payload ?? {},
        replay_of: original.id,
        actor_id: context.userId,
      });
      if (result.ok) sent += 1;
      else failed += 1;
      results.push({
        id: original.id,
        channel: original.channel,
        attempt: candidate.nextAttempt,
        outcome: result.ok ? "sent" : "failed",
        error: result.error ?? null,
      });
    }

    const correlationId = buildSecurityCorrelationId("secretry");
    await audit(context.supabase, {
      action: "notify_retried",
      correlationId,
      internalIds: [],
      details: `Reenvio automático: ${sent} enviada(s), ${failed} falha(s), ${deadLettered} em dead-letter.`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { summary: summarizeRetryPlan(plan), results },
    });

    return { sent, failed, deadLettered, results, summary: summarizeRetryPlan(plan), correlationId };
  });

/* ------------------------------------------------------------------ */
/* 6) Dead-letter: revisão e reprocessamento manual por correlation id  */
/* ------------------------------------------------------------------ */

/** Lista as mensagens em dead-letter agrupadas por correlation id. */
export const listDeadLetterDeliveries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(500).default(300),
        correlationId: z.string().max(160).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = (context.supabase as any)
      .from("security_notify_deliveries")
      .select(
        "id,correlation_id,kind,channel,status,attempt,http_status,error,target,internal_ids,replay_of,created_at",
      )
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.correlationId) q = q.eq("correlation_id", data.correlationId);
    const { data: rows, error } = await q;
    if (error) return { groups: [], summary: { total: 0, open: 0, recovered: 0, channels: [] }, error: error.message };
    const groups = groupDeadLetters((rows ?? []) as DeadLetterRow[]).map((g) => ({
      ...g,
      rows: g.rows.map(({ payload: _payload, ...rest }) => rest),
    }));
    return { groups, summary: summarizeDeadLetters(groups), error: null as string | null };
  });

/**
 * Reprocessa manualmente todas as mensagens em dead-letter de um correlation
 * id, ignorando o limite de tentativas (decisão explícita do admin).
 */
export const replayDeadLetterDeliveries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        correlationId: z.string().min(1).max(160),
        channels: z.array(z.string().max(40)).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const sb = context.supabase as any;

    const { data: rows, error } = await sb
      .from("security_notify_deliveries")
      .select("*")
      .eq("correlation_id", data.correlationId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);

    const groups = groupDeadLetters((rows ?? []) as DeadLetterRow[]);
    const group = groups.find((g) => g.correlation_id === data.correlationId);
    if (!group) return { ok: false, sent: 0, failed: 0, results: [], error: "nenhuma mensagem em dead-letter" };

    const byId = new Map<string, any>((rows ?? []).map((r: any) => [r.id as string, r]));
    const seen = new Set<string>();
    const results: Array<{ channel: string; ok: boolean; error?: string | null }> = [];
    let sent = 0;
    let failed = 0;

    for (const dl of group.rows) {
      if (data.channels?.length && !data.channels.includes(dl.channel)) continue;
      if (seen.has(dl.channel)) continue;
      seen.add(dl.channel);

      const original = byId.get(dl.id);
      const payload = original?.payload ?? {};
      const result = await sendToChannel(sb, dl.channel, payload);
      await sb.from("security_notify_deliveries").insert({
        correlation_id: data.correlationId,
        kind: dl.kind,
        channel: dl.channel,
        status: result.ok ? "sent" : "failed",
        attempt: (Number(dl.attempt) || 1) + 1,
        http_status: result.httpStatus ?? null,
        error: result.error ?? null,
        target: result.target ?? original?.target ?? null,
        internal_ids: original?.internal_ids ?? [],
        payload,
        replay_of: dl.id,
        actor_id: context.userId,
      });
      if (result.ok) sent += 1;
      else failed += 1;
      results.push({ channel: dl.channel, ok: result.ok, error: result.error ?? null });
    }

    await audit(sb, {
      action: "notify_retried",
      correlationId: data.correlationId,
      internalIds: [],
      details: `Reprocessamento manual de dead-letter: ${sent} enviada(s), ${failed} falha(s).`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { source: "dead_letter_manual", results },
    });

    return { ok: failed === 0, sent, failed, results, error: null as string | null };
  });

/* ------------------------------------------------------------------ */
/* 7) Retenção e expiração da trilha de auditoria e dos exports         */
/* ------------------------------------------------------------------ */

const RETENTION_KEY = "security_retention_config";

export const getSecurityRetention = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({}).parse(d ?? {}))
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data } = await (context.supabase as any)
      .from("app_settings")
      .select("value,updated_at")
      .eq("key", RETENTION_KEY)
      .maybeSingle();
    return {
      config: normalizeRetention((data?.value ?? null) as any),
      updatedAt: (data?.updated_at as string | null) ?? null,
    };
  });

export const saveSecurityRetention = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        enabled: z.boolean().default(true),
        auditDays: z.number().int().default(DEFAULT_SECURITY_RETENTION.auditDays),
        deliveriesDays: z.number().int().default(DEFAULT_SECURITY_RETENTION.deliveriesDays),
        exportsDays: z.number().int().default(DEFAULT_SECURITY_RETENTION.exportsDays),
        scanRunsDays: z.number().int().default(DEFAULT_SECURITY_RETENTION.scanRunsDays),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const config = normalizeRetention(data);
    const { error } = await (context.supabase as any)
      .from("app_settings")
      .upsert({ key: RETENTION_KEY, value: config, updated_by: context.userId, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message);

    const correlationId = buildSecurityCorrelationId("secret");
    await audit(context.supabase, {
      action: "retention_saved",
      correlationId,
      internalIds: [],
      details: `Retenção de segurança atualizada (auditoria ${config.auditDays}d, entregas ${config.deliveriesDays}d, exports ${config.exportsDays}d).`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { config },
    });
    return { config, correlationId };
  });

/** Executa o expurgo conforme a configuração salva. */
export const purgeSecurityRetention = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ dryRun: z.boolean().default(false) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const sb = context.supabase as any;
    const { data: row } = await sb.from("app_settings").select("value").eq("key", RETENTION_KEY).maybeSingle();
    const config = normalizeRetention((row?.value ?? null) as any);
    const cuts = retentionCutoffs(config);
    const result: PurgeResult = { audit: 0, deliveries: 0, exports: 0, scanRuns: 0 };

    if (!config.enabled) {
      return { config, cuts, result, dryRun: data.dryRun, summary: summarizePurge(result, config) };
    }

    const count = async (table: string, column: string, cutoff: string) => {
      const { count: c } = await sb
        .from(table)
        .select("id", { count: "exact", head: true })
        .lt(column, cutoff);
      return c ?? 0;
    };

    result.audit = await count("admin_sensitive_audit", "created_at", cuts.audit);
    result.deliveries = await count("security_notify_deliveries", "created_at", cuts.deliveries);
    result.exports = await count("export_audit_log", "started_at", cuts.exports);
    result.scanRuns = await count("security_scan_runs", "started_at", cuts.scanRuns);

    if (!data.dryRun) {
      await sb.from("security_notify_deliveries").delete().lt("created_at", cuts.deliveries);
      await sb.from("security_scan_runs").delete().lt("started_at", cuts.scanRuns);
      await sb.from("admin_sensitive_audit").delete().lt("created_at", cuts.audit);
      try {
        await sb.rpc("purge_export_audit", { _older_than_days: config.exportsDays });
      } catch {
        /* RPC opcional */
      }
    }

    const correlationId = buildSecurityCorrelationId("secpurge");
    await audit(sb, {
      action: "retention_purged",
      correlationId,
      internalIds: [],
      details: summarizePurge(result, config),
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { config, cuts, dryRun: data.dryRun },
    });

    return { config, cuts, result, dryRun: data.dryRun, summary: summarizePurge(result, config), correlationId };
  });

/* ------------------------------------------------------------------ */
/* 8) Export paginado dos dead-letters (CSV/JSON) + replay em lote      */
/* ------------------------------------------------------------------ */

const deadLetterFilterSchema = z.object({
  correlationId: z.string().max(160).optional().nullable(),
  internalId: z.string().max(160).optional().nullable(),
  from: z.string().max(40).optional().nullable(),
  to: z.string().max(40).optional().nullable(),
  status: z.enum(["all", "open", "recovered"]).default("all"),
});

async function loadDeadLetterGroups(sb: any, limit = 2000) {
  const { data: rows, error } = await sb
    .from("security_notify_deliveries")
    .select("id,correlation_id,kind,channel,status,attempt,http_status,error,target,internal_ids,replay_of,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return groupDeadLetters((rows ?? []) as DeadLetterRow[]);
}

/** Export paginado dos dead-letters filtrados, em CSV ou JSON. */
export const exportDeadLettersPage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        filter: deadLetterFilterSchema.default({ status: "all" }),
        format: z.enum(["csv", "json"]).default("csv"),
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(5000).default(500),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const sb = context.supabase as any;
    const filter = data.filter as DeadLetterFilter;
    const groups = filterDeadLetterGroups(await loadDeadLetterGroups(sb), filter);
    const page = paginateDeadLetters(buildDeadLetterRows(groups), data.page, data.pageSize);
    const content =
      data.format === "json"
        ? deadLettersToJson(page, filter)
        : deadLettersToCsv(page.rows, page.page === 1);

    const correlationId = buildSecurityCorrelationId("dlexport");
    await audit(sb, {
      action: "audit_exported",
      correlationId,
      internalIds: [],
      details: `Export de dead-letters (${data.format.toUpperCase()}) página ${page.page}/${page.totalPages} — ${page.rows.length} linha(s).`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { filter, page: page.page, pageSize: page.pageSize, total: page.total },
    });

    return {
      content,
      format: data.format,
      fileName: `dead-letters-p${page.page}-${new Date().toISOString().slice(0, 10)}.${data.format}`,
      page: page.page,
      pageSize: page.pageSize,
      total: page.total,
      totalPages: page.totalPages,
      hasMore: page.hasMore,
      rows: page.rows.length,
      correlationId,
    };
  });

/** Prévia da seleção de replay em lote (sem enviar nada). */
export const previewBulkReplay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ filter: deadLetterFilterSchema.default({ status: "open" }), max: z.number().int().min(1).max(100).default(25) }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const groups = await loadDeadLetterGroups(context.supabase as any);
    const sel = selectDeadLettersForReplay(groups, { ...(data.filter as DeadLetterFilter), max: data.max });
    return { correlationIds: sel.correlationIds, totalRows: sel.totalRows, summary: sel.summary };
  });

/** Reprocessa dead-letters em lote por faixa de timestamps e/ou status. */
export const replayDeadLettersBulk = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        filter: deadLetterFilterSchema.default({ status: "open" }),
        max: z.number().int().min(1).max(100).default(25),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const sb = context.supabase as any;
    const all = await loadDeadLetterGroups(sb);
    const sel = selectDeadLettersForReplay(all, { ...(data.filter as DeadLetterFilter), max: data.max });
    if (sel.correlationIds.length === 0) {
      return { ok: true, sent: 0, failed: 0, processed: 0, summary: sel.summary, results: [], correlationId: null as string | null };
    }

    const { data: rawRows } = await sb
      .from("security_notify_deliveries")
      .select("*")
      .in("correlation_id", sel.correlationIds)
      .order("created_at", { ascending: false })
      .limit(1000);
    const byId = new Map<string, any>(((rawRows ?? []) as any[]).map((r) => [r.id as string, r]));

    const results: Array<{ correlationId: string; channel: string; ok: boolean; error?: string | null }> = [];
    let sent = 0;
    let failed = 0;

    for (const group of sel.groups) {
      const seen = new Set<string>();
      for (const dl of group.rows) {
        if (seen.has(dl.channel)) continue;
        seen.add(dl.channel);
        const original = byId.get(dl.id);
        const payload = original?.payload ?? {};
        const result = await sendToChannel(sb, dl.channel, payload);
        await sb.from("security_notify_deliveries").insert({
          correlation_id: group.correlation_id,
          kind: dl.kind,
          channel: dl.channel,
          status: result.ok ? "sent" : "failed",
          attempt: (Number(dl.attempt) || 1) + 1,
          http_status: result.httpStatus ?? null,
          error: result.error ?? null,
          target: result.target ?? original?.target ?? null,
          internal_ids: original?.internal_ids ?? [],
          payload,
          replay_of: dl.id,
          actor_id: context.userId,
        });
        if (result.ok) sent += 1;
        else failed += 1;
        results.push({ correlationId: group.correlation_id, channel: dl.channel, ok: result.ok, error: result.error ?? null });
      }
    }

    const correlationId = buildSecurityCorrelationId("dlbulk");
    const summary = `Replay em lote: ${sel.correlationIds.length} correlation id(s), ${sent} enviada(s), ${failed} falha(s).`;
    await audit(sb, {
      action: "notify_retried",
      correlationId,
      internalIds: [],
      details: summary,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { source: "dead_letter_bulk", filter: data.filter, results },
    });

    return { ok: failed === 0, sent, failed, processed: sel.correlationIds.length, summary, results, correlationId };
  });

/* ------------------------------------------------------------------ */
/* 9) Ack dos alertas operacionais de health 503                        */
/* ------------------------------------------------------------------ */

const HEALTH_ACK_KEY = "security_health_ack";

export const getHealthAck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({}).parse(d ?? {}))
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data } = await (context.supabase as any)
      .from("app_settings")
      .select("value,updated_at")
      .eq("key", HEALTH_ACK_KEY)
      .maybeSingle();
    const ack = (data?.value ?? null) as HealthAck | null;
    return { ack, description: describeAck(ack), updatedAt: (data?.updated_at as string | null) ?? null };
  });

/** Reconhece o alerta de health 503 por uma janela de tempo em minutos. */
export const ackHealthAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        minutes: z.number().int().min(5).max(1440).default(60),
        note: z.string().max(500).optional(),
        signature: z.string().max(400).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const sb = context.supabase as any;

    let signature = data.signature ?? "";
    if (!signature) {
      const { data: last } = await sb
        .from("security_notify_deliveries")
        .select("payload,created_at")
        .eq("kind", "health_down")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      signature = healthSignature((last?.payload as any)?.payload?.modules ?? []);
    }

    const ack = buildAck({
      minutes: clampAckMinutes(data.minutes),
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      note: data.note ?? null,
      signature,
    });

    const { error } = await sb
      .from("app_settings")
      .upsert({ key: HEALTH_ACK_KEY, value: ack, updated_by: context.userId, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message);

    const correlationId = buildSecurityCorrelationId("healthack");
    await audit(sb, {
      action: "health_down_alert",
      correlationId,
      internalIds: [],
      details: `Alerta de health 503 reconhecido por ${clampAckMinutes(data.minutes)} min (condição: ${signature}).`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { ack },
    });

    return { ack, description: describeAck(ack), correlationId };
  });

/** Remove o ack, voltando a receber alertas imediatamente. */
export const clearHealthAck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({}).parse(d ?? {}))
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    await (context.supabase as any).from("app_settings").delete().eq("key", HEALTH_ACK_KEY);
    return { ack: null as HealthAck | null, description: describeAck(null) };
  });
