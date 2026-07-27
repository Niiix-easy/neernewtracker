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

export const listMyNotificationQueue = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("app_notification_queue")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return (data ?? []).map(toItem);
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
