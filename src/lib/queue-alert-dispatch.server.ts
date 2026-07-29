/**
 * Dispatch dos alertas da fila de notificações para canais configuráveis
 * (Slack/Webhook + e-mail interno) definidos em `alert_destinations`
 * (integration_key = `notification_queue`).
 *
 * Throttling: além do cooldown do próprio threshold, respeita o
 * `cooldown_minutes` do destino — se já houve alerta do mesmo `metric`
 * dentro da janela, o envio externo é suprimido (evita spam quando a fila
 * fica em falha persistente).
 */

export const QUEUE_ALERT_INTEGRATION_KEY = "notification_queue";

const SEVERITY_ORDER = { info: 0, warn: 1, error: 2, critical: 3 } as const;
export type AlertSeverity = keyof typeof SEVERITY_ORDER;

export type QueueAlertDestination = {
  enabled: boolean;
  slack_webhook_url: string | null;
  email_to: string | null;
  min_severity: AlertSeverity | null;
  cooldown_minutes: number | null;
};

export type DispatchDecision =
  | { send: true }
  | { send: false; reason: "disabled" | "severity" | "throttled" | "no_channel" };

/** Decide (lógica pura) se o alerta deve sair para os canais externos. */
export function decideDispatch(
  dest: QueueAlertDestination | null,
  severity: AlertSeverity,
  lastSentAt: string | null,
  now: Date = new Date(),
): DispatchDecision {
  if (!dest || !dest.enabled) return { send: false, reason: "disabled" };
  if (!dest.slack_webhook_url && !dest.email_to) return { send: false, reason: "no_channel" };
  const min = (dest.min_severity ?? "warn") as AlertSeverity;
  if (SEVERITY_ORDER[severity] < SEVERITY_ORDER[min]) return { send: false, reason: "severity" };
  const cooldownMs = Math.max(0, dest.cooldown_minutes ?? 15) * 60_000;
  if (lastSentAt && cooldownMs > 0) {
    const elapsed = now.getTime() - new Date(lastSentAt).getTime();
    if (Number.isFinite(elapsed) && elapsed < cooldownMs) return { send: false, reason: "throttled" };
  }
  return { send: true };
}

export type QueueAlertPayload = {
  metric: string;
  severity: AlertSeverity;
  subject: string;
  body: string;
  correlationId: string;
  deepLink: string | null;
  baseUrl: string;
};

/**
 * Envia o alerta para os destinos configurados. Nunca lança — falhas de
 * canal externo não podem derrubar o job de retentativa.
 */
export async function dispatchQueueAlert(
  supabaseAdmin: {
    from: (t: string) => any;
  },
  payload: QueueAlertPayload,
): Promise<{ dispatched: string[]; skipped: string | null }> {
  const dispatched: string[] = [];
  try {
    const { data: dest } = await supabaseAdmin
      .from("alert_destinations")
      .select("enabled, slack_webhook_url, email_to, min_severity, cooldown_minutes")
      .eq("integration_key", QUEUE_ALERT_INTEGRATION_KEY)
      .maybeSingle();

    const { data: last } = await supabaseAdmin
      .from("notification_threshold_alerts")
      .select("created_at")
      .eq("metric", payload.metric)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const decision = decideDispatch(
      (dest as QueueAlertDestination | null) ?? null,
      payload.severity,
      last?.created_at ?? null,
    );
    if (!decision.send) return { dispatched, skipped: decision.reason };

    const link = payload.deepLink
      ? `${payload.baseUrl}${payload.deepLink}`
      : `${payload.baseUrl}/admin/notification-queue`;
    const text = `🚨 *${payload.subject}*\n${payload.body}\nCorrelation: \`${payload.correlationId}\`\n${link}`;

    if (dest?.slack_webhook_url) {
      try {
        await fetch(dest.slack_webhook_url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
        dispatched.push("webhook");
      } catch {
        /* canal externo é best-effort */
      }
    }
    if (dest?.email_to) {
      try {
        await supabaseAdmin.from("webhook_notifications_sent").insert({
          channel: "email",
          recipient: dest.email_to,
          subject: payload.subject,
          body: text,
          severity: payload.severity,
          metadata: { metric: payload.metric, correlationId: payload.correlationId, link },
        });
        dispatched.push("email");
      } catch {
        /* idem */
      }
    }
  } catch {
    /* nunca propaga */
  }
  return { dispatched, skipped: null };
}
