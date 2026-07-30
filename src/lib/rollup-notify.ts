/**
 * MÓDULO INDEPENDENTE — Notificações do rollup diário (Slack/webhook/interno).
 *
 * Lógica pura: montagem da mensagem, link de reenfileiramento e regra de
 * cooldown. O envio HTTP fica na server function do módulo.
 */

export type RollupNotifySettings = {
  enabled: boolean;
  slack_webhook_url: string | null;
  webhook_url: string | null;
  internal_enabled: boolean;
  cooldown_minutes: number;
  admin_base_url: string | null;
  max_retries: number;
  base_backoff_seconds: number;
};

export const DEFAULT_ROLLUP_NOTIFY_SETTINGS: RollupNotifySettings = {
  enabled: true,
  slack_webhook_url: null,
  webhook_url: null,
  internal_enabled: true,
  cooldown_minutes: 60,
  admin_base_url: null,
  max_retries: 3,
  base_backoff_seconds: 60,
};

export type RollupNotifyInput = {
  kind: "failure" | "delay";
  detail: string | null;
  delayHours: number | null;
  lastSuccessAt: string | null;
  alertId: string | null;
};

/** Link direto que abre o Admin já pronto para reenfileirar o alerta. */
export function requeueLink(baseUrl: string | null | undefined, alertId: string | null): string {
  const base = (baseUrl ?? "").replace(/\/+$/, "");
  const path = `/admin/rollup-alerts?requeue=${encodeURIComponent(alertId ?? "latest")}`;
  return `${base}${path}`;
}

export function buildRollupNotifyText(input: RollupNotifyInput, link: string): string {
  const title = input.kind === "failure" ? "🚨 Rollup diário falhou" : "⏱️ Rollup diário atrasado";
  const lines = [
    title,
    `Detalhe: ${input.detail ?? "sem detalhe"}`,
    input.delayHours !== null ? `Atraso: ${input.delayHours}h` : null,
    `Último sucesso: ${input.lastSuccessAt ?? "nunca"}`,
    `Reenfileirar: ${link}`,
  ].filter(Boolean) as string[];
  return lines.join("\n");
}

export function buildRollupNotifyPayload(input: RollupNotifyInput, link: string) {
  return {
    type: "campaign_rollup_alert",
    kind: input.kind,
    detail: input.detail,
    delayHours: input.delayHours,
    lastSuccessAt: input.lastSuccessAt,
    alertId: input.alertId,
    requeueLink: link,
    text: buildRollupNotifyText(input, link),
    sentAt: new Date().toISOString(),
  };
}

/** Suprime avisos repetidos dentro da janela de cooldown. */
export function shouldNotify(
  lastNotifiedAt: string | null,
  settings: RollupNotifySettings,
  now: Date = new Date(),
): boolean {
  if (!settings.enabled) return false;
  if (!lastNotifiedAt) return true;
  const t = Date.parse(lastNotifiedAt);
  if (Number.isNaN(t)) return true;
  return now.getTime() - t >= settings.cooldown_minutes * 60_000;
}

export function activeChannels(settings: RollupNotifySettings): string[] {
  const out: string[] = [];
  if (settings.slack_webhook_url) out.push("slack");
  if (settings.webhook_url) out.push("webhook");
  if (settings.internal_enabled) out.push("internal");
  return out;
}
