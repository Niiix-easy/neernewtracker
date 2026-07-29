import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isAdmin } from "@/lib/admin-check";
import { computeChannelMetrics, type ChannelAttemptRow } from "@/lib/alert-retry";

async function assertAdmin(context: unknown) {
  const ctx = context as unknown as { supabase: any; userId: string };
  if (!(await isAdmin(ctx.supabase, ctx.userId))) throw new Error("forbidden");
  return ctx;
}

/** Métricas de entrega de alertas por canal (sucesso, retries, dead-letter). */
export const getAlertChannelMetrics = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ windowHours: z.number().int().min(1).max(720).default(24) }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const ctx = await assertAdmin(context);
    const since = new Date(Date.now() - data.windowHours * 3600_000).toISOString();
    const { data: rows, error } = await ctx.supabase
      .from("alert_delivery_attempts")
      .select("channel, status, attempt_no, latency_ms, created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(5000);
    if (error) throw new Error(error.message);

    const { data: dead } = await ctx.supabase
      .from("alert_dead_letters")
      .select("id, channel, metric, correlation_id, attempts, last_error, status, created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(100);

    return {
      windowHours: data.windowHours,
      channels: computeChannelMetrics((rows ?? []) as ChannelAttemptRow[]),
      deadLetters: dead ?? [],
    };
  });

/** Marca um item de dead-letter como resolvido (após reprocessar manualmente). */
export const resolveAlertDeadLetter = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = await assertAdmin(context);
    const { error } = await ctx.supabase
      .from("alert_dead_letters")
      .update({ status: "resolved", resolved_at: new Date().toISOString() })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Reenvia um alerta parado na dead-letter usando a política de retry atual. */
export const replayAlertDeadLetter = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = await assertAdmin(context);
    const { data: row, error } = await ctx.supabase
      .from("alert_dead_letters")
      .select("id, channel, metric, correlation_id, payload")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Item não encontrado.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { deliverWithRetry } = await import("@/lib/queue-alert-dispatch.server");
    const payload = (row.payload ?? {}) as Record<string, any>;

    const result = await deliverWithRetry(supabaseAdmin as any, {
      channel: row.channel === "email" ? "email" : "webhook",
      metric: row.metric ?? "replay",
      correlationId: row.correlation_id ?? "replay",
      payload,
      send: async () => {
        if (row.channel === "email") {
          const { error: e } = await (supabaseAdmin as any)
            .from("webhook_notifications_sent")
            .insert({
              channel: "email",
              recipient: payload.to ?? null,
              subject: payload.subject ?? "Alerta reenviado",
              body: payload.text ?? "",
              severity: "warn",
              metadata: { replayOf: row.id },
            });
          return { ok: !e, status: null, error: e?.message ?? null };
        }
        const { data: dest } = await (supabaseAdmin as any)
          .from("alert_destinations")
          .select("slack_webhook_url")
          .eq("integration_key", "notification_queue")
          .maybeSingle();
        if (!dest?.slack_webhook_url) return { ok: false, status: 400, error: "no_service" };
        const r = await fetch(dest.slack_webhook_url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: payload.text ?? "Alerta reenviado" }),
        });
        return { ok: r.ok, status: r.status, error: r.ok ? null : "http_error" };
      },
    });

    if (result.delivered) {
      await ctx.supabase
        .from("alert_dead_letters")
        .update({ status: "resolved", resolved_at: new Date().toISOString() })
        .eq("id", row.id);
    }
    return result;
  });
