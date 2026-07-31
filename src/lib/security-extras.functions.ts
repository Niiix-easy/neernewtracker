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
