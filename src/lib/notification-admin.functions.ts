/**
 * Server functions administrativas da fila interna de notificações:
 *
 * - `getCorrelationTrail`: trilha de execução por correlation_id (tentativas,
 *   timestamps, backoff aplicado, erro completo) + estado de idempotência.
 * - `batchReprocessCorrelations`: reprocessamento em lote com resultado
 *   consolidado por correlation_id.
 * - `getQueueThresholds` / `updateQueueThresholds`: limites que disparam
 *   notificações internas de alerta.
 *
 * Todas exigem papel de administrador (checagem explícita via has_role).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { decideRetry, describeRateLimit } from "@/lib/notification-retry";
import type { AttemptEntry, BatchOutcome, QueueThresholds } from "@/lib/notification-thresholds";
import { DEFAULT_THRESHOLDS } from "@/lib/notification-thresholds";
import {
  ERROR_TYPES,
  TRAIL_SOURCES,
  countByErrorType,
  filterAttempts,
  toIsoBound,
  type ErrorType,
} from "@/lib/notification-trail-filters";

async function assertAdmin(context: { supabase: any; userId: string }) {
  const { data: isAdmin } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (!isAdmin) throw new Error("Acesso restrito a administradores.");
}

function toAttempt(row: any): AttemptEntry {
  return {
    id: row.id,
    queueItemId: row.queue_item_id,
    correlationId: row.correlation_id,
    kind: row.kind,
    attemptNo: Number(row.attempt_no ?? 0),
    outcome: row.outcome,
    statusAfter: row.status_after,
    backoffMs: row.backoff_ms,
    nextAttemptAt: row.next_attempt_at,
    error: row.error,
    source: row.source,
    createdAt: row.created_at,
  };
}

export type CorrelationTrail = {
  correlationId: string;
  items: {
    id: string;
    userId: string;
    kind: string;
    subject: string;
    status: string;
    attempts: number;
    maxAttempts: number;
    nextAttemptAt: string;
    lastError: string | null;
    createdAt: string;
  }[];
  attempts: AttemptEntry[];
  /** Cursor keyset para a próxima página de tentativas (mais antigas). */
  nextCursor: { createdAt: string; id: string } | null;
  errorTypeCounts: Record<ErrorType, number>;
  fromArchive: boolean;
  idempotency: {
    hasClaim: boolean;
    idempotencyKey: string | null;
    windowStartedAt: string | null;
    attemptsInWindow: number;
    lastRunAt: string | null;
    lastResult: Record<string, number>;
    canRetryNow: boolean;
    retryAfterMs: number;
    reason: string;
  };
};

/** Trilha completa de um correlation_id (tentativas + idempotência). */
export const getCorrelationTrail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        correlationId: z.string().trim().min(1).max(200),
        from: z.string().trim().max(40).nullable().optional(),
        to: z.string().trim().max(40).nullable().optional(),
        sources: z.array(z.enum(TRAIL_SOURCES)).nullable().optional(),
        outcomes: z.array(z.string().trim().max(40)).max(10).nullable().optional(),
        errorTypes: z.array(z.enum(ERROR_TYPES)).nullable().optional(),
        search: z.string().trim().max(200).nullable().optional(),
        limit: z.number().int().min(1).max(500).default(100),
        cursor: z.object({ createdAt: z.string(), id: z.string() }).nullable().optional(),
        includeArchive: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<CorrelationTrail> => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const table = data.includeArchive
      ? "notification_attempt_log_archive"
      : "notification_attempt_log";
    const fromIso = toIsoBound(data.from);
    const toIso = toIsoBound(data.to);

    // Paginação keyset (created_at DESC, id DESC) — usa o índice dedicado e
    // evita OFFSET caro em correlações com muitas tentativas.
    let attemptsQuery = supabaseAdmin
      .from(table)
      .select("*")
      .eq("correlation_id", data.correlationId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(data.limit + 1);
    if (fromIso) attemptsQuery = attemptsQuery.gte("created_at", fromIso);
    if (toIso) attemptsQuery = attemptsQuery.lte("created_at", toIso);
    if (data.sources?.length) attemptsQuery = attemptsQuery.in("source", data.sources);
    if (data.outcomes?.length) attemptsQuery = attemptsQuery.in("outcome", data.outcomes);
    if (data.cursor) {
      attemptsQuery = attemptsQuery.or(
        `created_at.lt.${data.cursor.createdAt},and(created_at.eq.${data.cursor.createdAt},id.lt.${data.cursor.id})`,
      );
    }

    const [{ data: items }, { data: attemptRows }, { data: claim }] = await Promise.all([
      supabaseAdmin
        .from("app_notification_queue")
        .select("id, user_id, kind, subject, status, attempts, max_attempts, next_attempt_at, last_error, created_at")
        .eq("correlation_id", data.correlationId)
        .order("created_at", { ascending: true })
        .limit(200),
      attemptsQuery,
      supabaseAdmin
        .from("notification_retry_claims")
        .select("*")
        .eq("user_id", context.userId)
        .eq("correlation_id", data.correlationId)
        .maybeSingle(),
    ]);

    const decision = decideRetry(
      claim
        ? {
            correlationId: claim.correlation_id,
            idempotencyKey: claim.idempotency_key,
            windowStartedAt: claim.window_started_at,
            attemptsInWindow: claim.attempts_in_window,
            lastResult: (claim.last_result ?? {}) as Record<string, unknown>,
            lastRunAt: claim.last_run_at,
          }
        : null,
      null,
    );

    const rows = attemptRows ?? [];
    const hasMore = rows.length > data.limit;
    const page = (hasMore ? rows.slice(0, data.limit) : rows).map(toAttempt);
    const last = page[page.length - 1];
    const attempts = filterAttempts(page, {
      errorTypes: data.errorTypes ?? null,
      search: data.search ?? null,
    }).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    return {
      correlationId: data.correlationId,
      nextCursor: hasMore && last ? { createdAt: last.createdAt, id: last.id } : null,
      errorTypeCounts: countByErrorType(page),
      fromArchive: data.includeArchive,
      items: (items ?? []).map((r) => ({
        id: r.id,
        userId: r.user_id,
        kind: r.kind,
        subject: r.subject,
        status: r.status,
        attempts: Number(r.attempts ?? 0),
        maxAttempts: Number(r.max_attempts ?? 5),
        nextAttemptAt: r.next_attempt_at,
        lastError: r.last_error,
        createdAt: r.created_at,
      })),
      attempts,
      idempotency: {
        hasClaim: !!claim,
        idempotencyKey: claim?.idempotency_key ?? null,
        windowStartedAt: claim?.window_started_at ?? null,
        attemptsInWindow: Number(claim?.attempts_in_window ?? 0),
        lastRunAt: claim?.last_run_at ?? null,
        lastResult: (claim?.last_result ?? {}) as Record<string, number>,
        canRetryNow: decision.kind === "run",
        retryAfterMs: decision.kind === "rate_limited" ? decision.retryAfterMs : 0,
        reason:
          decision.kind === "rate_limited"
            ? describeRateLimit(decision.retryAfterMs)
            : "Liberado para novo reprocessamento.",
      },
    };
  });

/** Reprocessamento em lote — consolida o resultado por correlation_id. */
export const batchReprocessCorrelations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        correlationIds: z.array(z.string().trim().min(1).max(200)).min(1).max(50),
        idempotencyKey: z.string().trim().min(8).max(120).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const results: BatchOutcome[] = [];

    for (const correlationId of [...new Set(data.correlationIds)]) {
      const perKey = data.idempotencyKey ? `${data.idempotencyKey}:${correlationId}` : null;
      const { data: claimRow } = await supabaseAdmin
        .from("notification_retry_claims")
        .select("*")
        .eq("user_id", context.userId)
        .eq("correlation_id", correlationId)
        .maybeSingle();

      const decision = decideRetry(
        claimRow
          ? {
              correlationId: claimRow.correlation_id,
              idempotencyKey: claimRow.idempotency_key,
              windowStartedAt: claimRow.window_started_at,
              attemptsInWindow: claimRow.attempts_in_window,
              lastResult: (claimRow.last_result ?? {}) as Record<string, unknown>,
              lastRunAt: claimRow.last_run_at,
            }
          : null,
        perKey,
      );

      if (decision.kind === "replay") {
        const r = decision.result as Record<string, number>;
        results.push({
          correlationId,
          requeued: Number(r.requeued ?? 0),
          exhausted: Number(r.exhausted ?? 0),
          total: Number(r.total ?? 0),
          rateLimited: false,
          replayed: true,
          message: "Resultado reaproveitado pela chave de idempotência.",
        });
        continue;
      }

      if (decision.kind === "rate_limited") {
        results.push({
          correlationId,
          requeued: 0,
          exhausted: 0,
          total: 0,
          rateLimited: true,
          replayed: false,
          message: describeRateLimit(decision.retryAfterMs),
        });
        continue;
      }

      const { data: rows, error } = await supabaseAdmin
        .from("app_notification_queue")
        .select("*")
        .eq("correlation_id", correlationId)
        .eq("status", "failed")
        .limit(100);
      if (error) {
        results.push({
          correlationId,
          requeued: 0,
          exhausted: 0,
          total: 0,
          rateLimited: false,
          replayed: false,
          message: `Erro: ${error.message}`,
        });
        continue;
      }

      let requeued = 0;
      let exhausted = 0;
      const nowIso = new Date().toISOString();
      for (const row of rows ?? []) {
        if (Number(row.attempts) >= Number(row.max_attempts)) {
          exhausted += 1;
          continue;
        }
        const { error: upErr } = await supabaseAdmin
          .from("app_notification_queue")
          .update({ status: "pending", next_attempt_at: nowIso })
          .eq("id", row.id);
        if (upErr) continue;
        requeued += 1;
        await supabaseAdmin.from("notification_attempt_log").insert({
          user_id: row.user_id,
          queue_item_id: row.id,
          correlation_id: correlationId,
          kind: row.kind,
          attempt_no: Number(row.attempts ?? 0) + 1,
          outcome: "requeued",
          status_after: "pending",
          backoff_ms: 0,
          next_attempt_at: nowIso,
          error: row.last_error,
          source: "admin_batch",
        });
      }

      const result = { requeued, exhausted, total: rows?.length ?? 0 };
      await supabaseAdmin.from("notification_retry_claims").upsert(
        {
          user_id: context.userId,
          correlation_id: correlationId,
          idempotency_key: perKey,
          window_started_at: decision.windowStartedAt,
          attempts_in_window: decision.attemptsInWindow,
          last_result: result as never,
          last_run_at: nowIso,
        },
        { onConflict: "user_id,correlation_id" },
      );

      results.push({
        correlationId,
        ...result,
        rateLimited: false,
        replayed: false,
        message: `${requeued} reenfileirado(s), ${exhausted} esgotado(s).`,
      });
    }

    return {
      results,
      totals: {
        correlations: results.length,
        requeued: results.reduce((a, r) => a + r.requeued, 0),
        exhausted: results.reduce((a, r) => a + r.exhausted, 0),
        rateLimited: results.filter((r) => r.rateLimited).length,
        replayed: results.filter((r) => r.replayed).length,
      },
    };
  });

/** Limites configurados + últimos alertas disparados. */
export const getQueueThresholds = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [{ data: row }, { data: alerts }] = await Promise.all([
      supabaseAdmin.from("notification_alert_thresholds").select("*").eq("id", true).maybeSingle(),
      supabaseAdmin
        .from("notification_threshold_alerts")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20),
    ]);
    const thresholds: QueueThresholds = row
      ? {
          pendingThreshold: row.pending_threshold,
          failedThreshold: row.failed_threshold,
          cooldownMinutes: row.cooldown_minutes,
          enabled: row.enabled,
          errorTypeThreshold: row.error_type_threshold ?? DEFAULT_THRESHOLDS.errorTypeThreshold,
          errorWindowMinutes: row.error_window_minutes ?? DEFAULT_THRESHOLDS.errorWindowMinutes,
        }
      : DEFAULT_THRESHOLDS;
    return {
      thresholds,
      updatedAt: row?.updated_at ?? null,
      alerts: (alerts ?? []).map((a) => ({
        id: a.id,
        metric: a.metric,
        observed: a.observed,
        threshold: a.threshold,
        correlationId: a.correlation_id,
        errorType: a.error_type ?? null,
        targetCorrelationId: a.target_correlation_id ?? null,
        recipients: a.recipients,
        deepLink: a.deep_link,
        createdAt: a.created_at,
      })),
    };

  });

export const updateQueueThresholds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        pendingThreshold: z.number().int().min(0).max(100000),
        failedThreshold: z.number().int().min(0).max(100000),
        cooldownMinutes: z.number().int().min(1).max(10080),
        enabled: z.boolean(),
        errorTypeThreshold: z.number().int().min(0).max(100000).default(5),
        errorWindowMinutes: z.number().int().min(5).max(10080).default(60),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("notification_alert_thresholds").upsert(
      {
        id: true,
        pending_threshold: data.pendingThreshold,
        failed_threshold: data.failedThreshold,
        cooldown_minutes: data.cooldownMinutes,
        enabled: data.enabled,
        error_type_threshold: data.errorTypeThreshold,
        error_window_minutes: data.errorWindowMinutes,
        updated_at: new Date().toISOString(),
        updated_by: context.userId,
      },
      { onConflict: "id" },
    );
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

