/**
 * MÓDULO INDEPENDENTE — Destinos de notificação de alertas de SLA.
 *
 * Lógica pura: decide para quais destinos um alerta deve ir (interno, e-mail,
 * Slack, webhook) e monta o conteúdo de cada mensagem. Sem banco nem rede.
 */
import type { SlaProfile } from "@/lib/sla-profiles";
import type { SlaAlertRow } from "@/lib/sla-alerts";
import { triggerLabel } from "@/lib/sla-alerts";
import { rollupKindLabel, scopeLabel } from "@/lib/sla-profiles";

export type NotifyTarget =
  | { channel: "internal" }
  | { channel: "email"; to: string }
  | { channel: "slack"; url: string }
  | { channel: "webhook"; url: string };

export type NotifyProfileConfig = Pick<
  SlaProfile,
  "notify_channels" | "notify_email" | "notify_slack_webhook" | "notify_webhook_url"
>;

/** Converte a configuração do perfil em destinos efetivos (ignora incompletos). */
export function resolveTargets(profile: NotifyProfileConfig): NotifyTarget[] {
  const channels = profile.notify_channels ?? ["internal"];
  const out: NotifyTarget[] = [];
  for (const channel of channels) {
    if (channel === "internal") out.push({ channel: "internal" });
    if (channel === "email" && profile.notify_email) out.push({ channel: "email", to: profile.notify_email });
    if (channel === "slack" && profile.notify_slack_webhook)
      out.push({ channel: "slack", url: profile.notify_slack_webhook });
    if (channel === "webhook" && profile.notify_webhook_url)
      out.push({ channel: "webhook", url: profile.notify_webhook_url });
  }
  return out;
}

export type AlertMessage = { subject: string; body: string; severity: string };

export function buildAlertMessage(
  alert: Pick<
    SlaAlertRow,
    "profile_name" | "rollup_kind" | "trigger" | "condition" | "severity" | "scope_source" | "scope_campaign"
  >,
  link = "/admin/sla-alerts",
): AlertMessage {
  const prefix = alert.severity === "critical" ? "[CRÍTICO]" : "[ATENÇÃO]";
  const scope = scopeLabel({ scope_source: alert.scope_source, scope_campaign: alert.scope_campaign });
  return {
    subject: `${prefix} SLA — ${alert.profile_name}`,
    body: [
      `Tipo: ${rollupKindLabel(alert.rollup_kind)}`,
      `Escopo: ${scope}`,
      `Disparo: ${triggerLabel(alert.trigger)}`,
      `Condição: ${alert.condition}`,
      `Detalhes: ${link}`,
    ].join("\n"),
    severity: alert.severity,
  };
}

/** Payload no formato de blocos simples aceito pelo Slack. */
export function slackPayload(msg: AlertMessage): Record<string, unknown> {
  return { text: `*${msg.subject}*\n${msg.body}` };
}

/** Payload genérico para webhooks de terceiros. */
export function webhookPayload(
  msg: AlertMessage,
  alert: { id?: string; profile_name: string; severity: string; condition: string },
  correlationId: string,
): Record<string, unknown> {
  return {
    type: "sla.alert",
    correlation_id: correlationId,
    alert_id: alert.id ?? null,
    profile: alert.profile_name,
    severity: alert.severity,
    condition: alert.condition,
    subject: msg.subject,
    body: msg.body,
    sent_at: new Date().toISOString(),
  };
}

export type DeliveryResult = { channel: string; ok: boolean; detail: string };

export function summarizeDeliveries(results: DeliveryResult[]): { sent: number; failed: number; channels: string[] } {
  return {
    sent: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    channels: [...new Set(results.map((r) => r.channel))],
  };
}
