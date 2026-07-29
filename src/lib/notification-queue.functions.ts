/**
 * Server functions da fila de notificações internas.
 *
 * Canal único: dentro do aplicativo. Nenhum provedor de e-mail é chamado.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  applyDeliveryAttempt,
  isDue,
  type QueuedNotification,
} from "@/lib/notification-queue";

type Serializable = string | number | boolean | null;

function toItem(row: any): QueuedNotification & { payload: Record<string, Serializable> } {
  return {
    id: row.id,
    kind: row.kind,
    sender: row.sender,
    subject: row.subject,
    body: row.body,
    correlationId: row.correlation_id,
    payload: (row.payload ?? {}) as Record<string, Serializable>,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    deliveredAt: row.delivered_at,
    readAt: row.read_at,
  };
}

const ListInput = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(5).max(200).default(20),
  search: z.string().trim().max(200).default(""),
  status: z.enum(["all", "pending", "delivered", "failed"]).default("all"),
  from: z.string().datetime().nullable().optional(),
  to: z.string().datetime().nullable().optional(),
  sortBy: z.enum(["created_at", "attempts", "status", "correlation_id"]).default("created_at"),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
});

/**
 * Lista paginada/ordenada da fila do usuário, com busca por correlation_id,
 * tipo ou assunto e recorte por período (created_at).
 */
export const listMyNotificationQueue = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ListInput.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    let query = context.supabase
      .from("app_notification_queue")
      .select("*", { count: "exact" })
      .eq("user_id", context.userId);

    if (data.status !== "all") query = query.eq("status", data.status);
    if (data.from) query = query.gte("created_at", data.from);
    if (data.to) query = query.lte("created_at", data.to);
    if (data.search) {
      const t = `%${data.search.replace(/[%,]/g, "")}%`;
      query = query.or(
        `correlation_id.ilike.${t},kind.ilike.${t},subject.ilike.${t}`,
      );
    }

    const fromIdx = (data.page - 1) * data.pageSize;
    const { data: rows, count, error } = await query
      .order(data.sortBy, { ascending: data.sortDir === "asc" })
      .range(fromIdx, fromIdx + data.pageSize - 1);
    if (error) throw new Error(error.message);

    return {
      items: (rows ?? []).map(toItem),
      total: count ?? 0,
      page: data.page,
      pageSize: data.pageSize,
    };
  });

/**
 * Reprocessa manualmente os itens com erro de um correlation_id,
 * respeitando o limite de tentativas (max_attempts).
 */
/**
 * Reprocessa itens em erro de um correlation_id.
 *
 * Protegido por rate limit (1 execução por correlation_id a cada 60s) e por
 * idempotência: reenviar a mesma `idempotencyKey` devolve o resultado já
 * registrado sem executar novamente.
 */
export const reprocessNotificationsByCorrelation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        correlationId: z.string().trim().min(1).max(200),
        idempotencyKey: z.string().trim().min(8).max(120).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { decideRetry, describeRateLimit } = await import("@/lib/notification-retry");
    const idempotencyKey = data.idempotencyKey ?? null;

    const { data: claimRow } = await supabaseAdmin
      .from("notification_retry_claims")
      .select("*")
      .eq("user_id", context.userId)
      .eq("correlation_id", data.correlationId)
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
      idempotencyKey,
    );

    if (decision.kind === "replay") {
      return {
        ...(decision.result as { requeued?: number; exhausted?: number; total?: number }),
        requeued: Number(decision.result.requeued ?? 0),
        exhausted: Number(decision.result.exhausted ?? 0),
        total: Number(decision.result.total ?? 0),
        replayed: true as const,
        rateLimited: false as const,
        retryAfterMs: 0,
        message: "Resultado reaproveitado pela chave de idempotência.",
      };
    }

    if (decision.kind === "rate_limited") {
      return {
        requeued: 0,
        exhausted: 0,
        total: 0,
        replayed: false as const,
        rateLimited: true as const,
        retryAfterMs: decision.retryAfterMs,
        message: describeRateLimit(decision.retryAfterMs),
      };
    }

    const { data: rows, error } = await supabaseAdmin
      .from("app_notification_queue")
      .select("*")
      .eq("user_id", context.userId)
      .eq("correlation_id", data.correlationId)
      .eq("status", "failed")
      .limit(50);
    if (error) throw new Error(error.message);

    let requeued = 0;
    let exhausted = 0;
    for (const row of rows ?? []) {
      if (Number(row.attempts) >= Number(row.max_attempts)) {
        exhausted += 1;
        continue;
      }
      const nowIso = new Date().toISOString();
      const { error: upErr } = await supabaseAdmin
        .from("app_notification_queue")
        .update({ status: "pending", next_attempt_at: nowIso })
        .eq("id", row.id);
      if (!upErr) {
        requeued += 1;
        await supabaseAdmin.from("notification_attempt_log").insert({
          user_id: context.userId,
          queue_item_id: row.id,
          correlation_id: data.correlationId,
          kind: row.kind,
          attempt_no: Number(row.attempts ?? 0) + 1,
          outcome: "requeued",
          status_after: "pending",
          backoff_ms: 0,
          next_attempt_at: nowIso,
          error: row.last_error,
          source: "manual",
        });
      }
    }

    const result = { requeued, exhausted, total: rows?.length ?? 0 };
    const claimedAt = new Date().toISOString();
    await supabaseAdmin.from("notification_retry_claims").upsert(
      {
        user_id: context.userId,
        correlation_id: data.correlationId,
        idempotency_key: idempotencyKey,
        window_started_at: decision.windowStartedAt,
        attempts_in_window: decision.attemptsInWindow,
        last_result: result as never,
        last_run_at: claimedAt,
      },
      { onConflict: "user_id,correlation_id" },
    );

    return {
      ...result,
      replayed: false as const,
      rateLimited: false as const,
      retryAfterMs: 0,
      message: `Reprocessamento executado: ${requeued} reenfileirado(s), ${exhausted} esgotado(s).`,
    };
  });



/**
 * Processa a fila do usuário: marca como entregue o que está vencido e
 * reagenda com backoff exponencial quando a entrega falha (até 5 tentativas).
 */
export const processMyNotificationQueue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const nowIso = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from("app_notification_queue")
      .select("*")
      .eq("user_id", context.userId)
      .eq("status", "pending")
      .lte("next_attempt_at", nowIso)
      .limit(20);
    if (error) throw new Error(error.message);

    let delivered = 0;
    let retried = 0;
    let failed = 0;

    for (const row of data ?? []) {
      const item = toItem(row);
      if (!isDue(item)) continue;
      // A "entrega" in-app é a marcação da linha como disponível no feed.
      const outcome = item.subject && item.body
        ? ({ ok: true } as const)
        : ({ ok: false, error: "mensagem_invalida" } as const);
      const next = applyDeliveryAttempt(item, outcome);
      const { error: upErr } = await supabaseAdmin
        .from("app_notification_queue")
        .update({
          status: next.status,
          attempts: next.attempts,
          next_attempt_at: next.nextAttemptAt,
          last_error: next.lastError ?? null,
          delivered_at: next.deliveredAt ?? null,
        })
        .eq("id", item.id);
      if (upErr) {
        retried += 1;
        continue;
      }
      await supabaseAdmin.from("notification_attempt_log").insert({
        user_id: context.userId,
        queue_item_id: item.id,
        correlation_id: item.correlationId,
        kind: item.kind,
        attempt_no: next.attempts,
        outcome: next.status === "delivered" ? "delivered" : outcome.ok ? "retry" : "error",
        status_after: next.status,
        backoff_ms:
          next.status === "pending"
            ? Math.max(0, new Date(next.nextAttemptAt).getTime() - Date.now())
            : null,
        next_attempt_at: next.status === "pending" ? next.nextAttemptAt : null,
        error: next.lastError ?? null,
        source: "process",
      });
      if (next.status === "delivered") delivered += 1;
      else if (next.status === "failed") failed += 1;
      else retried += 1;
    }

    return { delivered, retried, failed };
  });

export const markNotificationRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("app_notification_queue")
      .update({ read_at: new Date().toISOString() })
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
