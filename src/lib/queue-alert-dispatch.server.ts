/**
 * Dispatch dos alertas da fila de notificações para canais configuráveis
 * (Slack/Webhook + e-mail interno) definidos em `alert_destinations`
 * (integration_key = `notification_queue`).
 *
 * Throttling: além do cooldown do próprio threshold, respeita o
 * `cooldown_minutes` do destino — se já houve alerta do mesmo `metric`
 * dentro da janela, o envio externo é suprimido (evita spam quando a fila
 * fica em falha persistente).
 *
 * Confiabilidade: cada canal é entregue com retentativa e backoff
 * exponencial; toda tentativa vai para `alert_delivery_attempts` e, quando
 * todas falham (ou o erro é permanente), o alerta cai em `alert_dead_letters`
 * para reprocessamento manual no Admin.
 */
import {
  ALERT_RETRY,
  alertBackoffMs,
  decideRetry,
  type AlertChannel,
  type AlertRetryConfig,
} from "@/lib/alert-retry";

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

type AdminClient = { from: (t: string) => any };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 10_000)));

/**
 * Entrega em um canal com retry + backoff. Registra cada tentativa e envia
 * para dead-letter quando esgota ou o erro é permanente.
 */
export async function deliverWithRetry(
  supabaseAdmin: AdminClient,
  args: {
    channel: AlertChannel;
    metric: string;
    correlationId: string;
    payload: Record<string, unknown>;
    send: () => Promise<{ ok: boolean; status?: number | null; error?: string | null }>;
    /** Origem da entrega: envio inicial, reprocesso manual ou automático. */
    mode?: "initial" | "manual_replay" | "auto_replay";
    /** Id do item de dead-letter reprocessado (quando aplicável). */
    replayOf?: string | null;
    /** Admin que acionou o reprocesso manual. */
    actorUserId?: string | null;
  },
  cfg: AlertRetryConfig = ALERT_RETRY,
): Promise<{ delivered: boolean; attempts: number; deadLettered: boolean }> {
  let attempt = 1;
  for (;;) {
    const startedAt = Date.now();
    let ok = false;
    let status: number | null = null;
    let error: string | null = null;
    try {
      const res = await args.send();
      ok = res.ok;
      status = res.status ?? null;
      error = res.error ?? null;
    } catch (e) {
      ok = false;
      error = e instanceof Error ? e.message : String(e);
    }
    const latency = Date.now() - startedAt;

    if (ok) {
      await logAttempt(supabaseAdmin, {
        ...args,
        attempt,
        status: "delivered",
        httpStatus: status,
        latency,
        backoffMs: null,
        nextAttemptAt: null,
        error: null,
      });
      return { delivered: true, attempts: attempt, deadLettered: false };
    }

    const decision = decideRetry(attempt, status, error, Math.random, cfg);
    if (decision.action === "retry") {
      await logAttempt(supabaseAdmin, {
        ...args,
        attempt,
        status: "retrying",
        httpStatus: status,
        latency,
        backoffMs: decision.delayMs,
        nextAttemptAt: new Date(Date.now() + decision.delayMs).toISOString(),
        error,
      });
      await sleep(decision.delayMs);
      attempt = decision.attempt;
      continue;
    }

    await logAttempt(supabaseAdmin, {
      ...args,
      attempt,
      status: "dead_letter",
      httpStatus: status,
      latency,
      backoffMs: null,
      nextAttemptAt: null,
      error: `${decision.reason}: ${error ?? status ?? "unknown"}`,
    });
    try {
      await supabaseAdmin.from("alert_dead_letters").insert({
        integration_key: QUEUE_ALERT_INTEGRATION_KEY,
        channel: args.channel,
        metric: args.metric,
        correlation_id: args.correlationId,
        payload: args.payload,
        attempts: attempt,
        last_error: `${decision.reason}: ${error ?? status ?? "unknown"}`,
        status: "pending",
      });
    } catch {
      /* dead-letter é best-effort */
    }
    return { delivered: false, attempts: attempt, deadLettered: true };
  }
}

async function logAttempt(
  supabaseAdmin: AdminClient,
  a: {
    channel: string;
    metric: string;
    correlationId: string;
    attempt: number;
    status: string;
    mode?: "initial" | "manual_replay" | "auto_replay";
    replayOf?: string | null;
    actorUserId?: string | null;
    httpStatus: number | null;
    latency: number;
    backoffMs: number | null;
    nextAttemptAt: string | null;
    error: string | null;
  },
) {
  try {
    await supabaseAdmin.from("alert_delivery_attempts").insert({
      integration_key: QUEUE_ALERT_INTEGRATION_KEY,
      channel: a.channel,
      metric: a.metric,
      correlation_id: a.correlationId,
      attempt_no: a.attempt,
      status: a.status,
      http_status: a.httpStatus,
      latency_ms: a.latency,
      backoff_ms: a.backoffMs,
      next_attempt_at: a.nextAttemptAt,
      error: a.error,
      mode: a.mode ?? "initial",
      replay_of: a.replayOf ?? null,
      actor_user_id: a.actorUserId ?? null,
    });
  } catch {
    /* telemetria nunca derruba a entrega */
  }
}

/** Monta o texto único usado nos dois canais. */
export function buildAlertText(payload: QueueAlertPayload, link: string): string {
  return `🚨 *${payload.subject}*\n${payload.body}\nCorrelation: \`${payload.correlationId}\`\n${link}`;
}

/**
 * Envia o alerta para os destinos configurados, com retry/backoff por canal.
 * Nunca lança — falhas de canal externo não podem derrubar o job.
 */
export async function dispatchQueueAlert(
  supabaseAdmin: AdminClient,
  payload: QueueAlertPayload,
): Promise<{ dispatched: string[]; skipped: string | null; deadLettered: string[] }> {
  const dispatched: string[] = [];
  const deadLettered: string[] = [];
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
    if (!decision.send) return { dispatched, skipped: decision.reason, deadLettered };

    const link = payload.deepLink
      ? `${payload.baseUrl}${payload.deepLink}`
      : `${payload.baseUrl}/admin/notification-queue`;
    const text = buildAlertText(payload, link);

    if (dest?.slack_webhook_url) {
      const res = await deliverWithRetry(supabaseAdmin, {
        channel: "webhook",
        metric: payload.metric,
        correlationId: payload.correlationId,
        payload: { text, link, severity: payload.severity, subject: payload.subject },
        send: async () => {
          const r = await fetch(dest.slack_webhook_url as string, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text }),
          });
          return { ok: r.ok, status: r.status, error: r.ok ? null : await r.text().catch(() => null) };
        },
      });
      if (res.delivered) dispatched.push("webhook");
      if (res.deadLettered) deadLettered.push("webhook");
    }

    if (dest?.email_to) {
      const res = await deliverWithRetry(supabaseAdmin, {
        channel: "email",
        metric: payload.metric,
        correlationId: payload.correlationId,
        payload: { to: dest.email_to, subject: payload.subject, text, link },
        send: async () => {
          const { error } = await supabaseAdmin.from("webhook_notifications_sent").insert({
            channel: "email",
            recipient: dest.email_to,
            subject: payload.subject,
            body: text,
            severity: payload.severity,
            metadata: { metric: payload.metric, correlationId: payload.correlationId, link },
          });
          return { ok: !error, status: null, error: error?.message ?? null };
        },
      });
      if (res.delivered) dispatched.push("email");
      if (res.deadLettered) deadLettered.push("email");
    }
  } catch {
    /* nunca propaga */
  }
  return { dispatched, skipped: null, deadLettered };
}

export { alertBackoffMs };
