/**
 * Reenvio (manual e automático) de alertas parados em `alert_dead_letters`.
 * Compartilhado pelas server functions do Admin e pelo cron.
 */
import { deliverWithRetry } from "@/lib/queue-alert-dispatch.server";

type AdminClient = { from: (t: string) => any };

export type DeadLetterRow = {
  id: string;
  channel: string;
  metric: string | null;
  correlation_id: string | null;
  payload: Record<string, unknown> | null;
};

/** Reenvia um item da dead-letter usando a política de retry atual. */
export async function replayDeadLetter(
  supabaseAdmin: AdminClient,
  row: DeadLetterRow,
): Promise<{ id: string; delivered: boolean; attempts: number; error: string | null }> {
  const payload = (row.payload ?? {}) as Record<string, any>;
  try {
    const result = await deliverWithRetry(supabaseAdmin as never, {
      channel: row.channel === "email" ? "email" : "webhook",
      metric: row.metric ?? "replay",
      correlationId: row.correlation_id ?? "replay",
      payload,
      send: async () => {
        if (row.channel === "email") {
          const { error } = await supabaseAdmin.from("webhook_notifications_sent").insert({
            channel: "email",
            recipient: payload.to ?? null,
            subject: payload.subject ?? "Alerta reenviado",
            body: payload.text ?? "",
            severity: "warn",
            metadata: { replayOf: row.id },
          });
          return { ok: !error, status: null, error: error?.message ?? null };
        }
        const { data: dest } = await supabaseAdmin
          .from("alert_destinations")
          .select("slack_webhook_url")
          .eq("integration_key", "notification_queue")
          .maybeSingle();
        if (!dest?.slack_webhook_url) return { ok: false, status: 400, error: "no_service" };
        const r = await fetch(dest.slack_webhook_url as string, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: payload.text ?? "Alerta reenviado" }),
        });
        return { ok: r.ok, status: r.status, error: r.ok ? null : "http_error" };
      },
    });

    if (result.delivered) {
      await supabaseAdmin
        .from("alert_dead_letters")
        .update({ status: "resolved", resolved_at: new Date().toISOString() })
        .eq("id", row.id);
    } else {
      await supabaseAdmin
        .from("alert_dead_letters")
        .update({ attempts: result.attempts })
        .eq("id", row.id);
    }
    return { id: row.id, delivered: result.delivered, attempts: result.attempts, error: null };
  } catch (e) {
    return {
      id: row.id,
      delivered: false,
      attempts: 0,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** Reprocessa em lote os itens pendentes (usado pelo botão "automático" e pelo cron). */
export async function replayPendingDeadLetters(
  supabaseAdmin: AdminClient,
  opts: { channel?: string | null; max?: number } = {},
): Promise<{ processed: number; delivered: number; failed: number; results: Array<{ id: string; delivered: boolean }> }> {
  let q = supabaseAdmin
    .from("alert_dead_letters")
    .select("id, channel, metric, correlation_id, payload")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(Math.min(Math.max(opts.max ?? 20, 1), 100));
  if (opts.channel) q = q.eq("channel", opts.channel);

  const { data, error } = await q;
  if (error) throw new Error(error.message);

  const results: Array<{ id: string; delivered: boolean }> = [];
  let delivered = 0;
  for (const row of (data ?? []) as DeadLetterRow[]) {
    const res = await replayDeadLetter(supabaseAdmin, row);
    if (res.delivered) delivered += 1;
    results.push({ id: res.id, delivered: res.delivered });
  }
  return {
    processed: results.length,
    delivered,
    failed: results.length - delivered,
    results,
  };
}
