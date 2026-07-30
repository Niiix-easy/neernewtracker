/**
 * MÓDULO INDEPENDENTE — Perfis de SLA do rollup.
 *
 * Lógica pura de validação e normalização dos limites configuráveis por
 * tipo de rollup e escopo (origem/campanha). Sem banco, rede ou React.
 */

export const NOTIFY_CHANNELS = ["internal", "email", "slack", "webhook"] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];

export function notifyChannelLabel(c: string): string {
  switch (c) {
    case "internal":
      return "Notificação interna";
    case "email":
      return "E-mail";
    case "slack":
      return "Slack";
    case "webhook":
      return "Webhook";
    default:
      return c;
  }
}

export const ROLLUP_KINDS = ["daily", "incremental", "reconciliation", "export"] as const;
export type RollupKind = (typeof ROLLUP_KINDS)[number];

export type SlaProfile = {
  id: string;
  name: string;
  rollup_kind: string;
  scope_source: string | null;
  scope_campaign: string | null;
  window_days: number;
  target_hour_utc: number;
  max_delay_hours: number;
  max_failure_rate_pct: number;
  alerts_enabled: boolean;
  cooldown_minutes: number;
  active: boolean;
  version: number;
  notify_channels: string[];
  notify_email: string | null;
  notify_slack_webhook: string | null;
  notify_webhook_url: string | null;
  created_at: string;
  updated_at: string;
};

export type SlaProfileInput = {
  name: string;
  rollup_kind: string;
  scope_source: string | null;
  scope_campaign: string | null;
  window_days: number;
  target_hour_utc: number;
  max_delay_hours: number;
  max_failure_rate_pct: number;
  alerts_enabled: boolean;
  cooldown_minutes: number;
  active: boolean;
  notify_channels: string[];
  notify_email: string | null;
  notify_slack_webhook: string | null;
  notify_webhook_url: string | null;
};

export function rollupKindLabel(kind: string): string {
  switch (kind) {
    case "daily":
      return "Rollup diário";
    case "incremental":
      return "Recálculo incremental";
    case "reconciliation":
      return "Reconciliação";
    case "export":
      return "Exportação assíncrona";
    default:
      return kind;
  }
}

export function emptyProfileInput(): SlaProfileInput {
  return {
    name: "",
    rollup_kind: "daily",
    scope_source: null,
    scope_campaign: null,
    window_days: 14,
    target_hour_utc: 3,
    max_delay_hours: 2,
    max_failure_rate_pct: 20,
    alerts_enabled: true,
    cooldown_minutes: 60,
    active: true,
    notify_channels: ["internal"],
    notify_email: null,
    notify_slack_webhook: null,
    notify_webhook_url: null,
  };
}

export type ValidationResult = { valid: boolean; errors: Record<string, string> };

/** Valida os limites antes de gravar; mesma regra usada no servidor. */
export function validateProfile(input: SlaProfileInput, existingNames: string[] = []): ValidationResult {
  const errors: Record<string, string> = {};
  const name = input.name.trim();

  if (name.length < 3) errors.name = "Informe um nome com pelo menos 3 caracteres.";
  else if (name.length > 80) errors.name = "O nome deve ter no máximo 80 caracteres.";
  else if (existingNames.some((n) => n.trim().toLowerCase() === name.toLowerCase()))
    errors.name = "Já existe um perfil com esse nome.";

  if (!ROLLUP_KINDS.includes(input.rollup_kind as RollupKind)) errors.rollup_kind = "Tipo de rollup inválido.";

  if (!Number.isInteger(input.window_days) || input.window_days < 1 || input.window_days > 90)
    errors.window_days = "A janela deve ser um número inteiro entre 1 e 90 dias.";

  if (!Number.isInteger(input.target_hour_utc) || input.target_hour_utc < 0 || input.target_hour_utc > 23)
    errors.target_hour_utc = "O horário-alvo deve estar entre 0 e 23 (UTC).";

  if (!(input.max_delay_hours > 0) || input.max_delay_hours > 48)
    errors.max_delay_hours = "O atraso tolerado deve ser maior que 0 e no máximo 48 horas.";

  if (input.max_failure_rate_pct < 0 || input.max_failure_rate_pct > 100)
    errors.max_failure_rate_pct = "A taxa de falhas aceitável deve ficar entre 0% e 100%.";

  if (!Number.isInteger(input.cooldown_minutes) || input.cooldown_minutes < 0 || input.cooldown_minutes > 1440)
    errors.cooldown_minutes = "O intervalo entre avisos deve ser um inteiro entre 0 e 1440 minutos.";

  const channels = input.notify_channels ?? [];
  if (channels.length === 0) errors.notify_channels = "Escolha ao menos um destino de aviso.";
  else if (channels.some((c) => !NOTIFY_CHANNELS.includes(c as NotifyChannel)))
    errors.notify_channels = "Destino de aviso inválido.";

  if (channels.includes("email")) {
    const email = (input.notify_email ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))
      errors.notify_email = "Informe um e-mail válido para o destino de e-mail.";
  }
  if (channels.includes("slack") && !/^https:\/\/hooks\.slack\.com\//.test((input.notify_slack_webhook ?? "").trim()))
    errors.notify_slack_webhook = "Informe uma URL de webhook do Slack (https://hooks.slack.com/...).";
  if (channels.includes("webhook") && !/^https:\/\//.test((input.notify_webhook_url ?? "").trim()))
    errors.notify_webhook_url = "Informe uma URL https para o webhook.";

  if (input.scope_campaign && !input.scope_source)
    errors.scope_source = "Informe a origem quando restringir o perfil a uma campanha.";

  return { valid: Object.keys(errors).length === 0, errors };
}

/** Normaliza o input para gravação (trim, nulos e arredondamentos). */
export function normalizeProfile(input: SlaProfileInput): SlaProfileInput {
  const clean = (v: string | null) => {
    const t = (v ?? "").trim();
    return t.length ? t : null;
  };
  return {
    ...input,
    name: input.name.trim(),
    scope_source: clean(input.scope_source),
    scope_campaign: clean(input.scope_campaign),
    window_days: Math.round(input.window_days),
    target_hour_utc: Math.round(input.target_hour_utc),
    max_delay_hours: Math.round(input.max_delay_hours * 100) / 100,
    max_failure_rate_pct: Math.round(input.max_failure_rate_pct * 100) / 100,
    cooldown_minutes: Math.round(input.cooldown_minutes),
    notify_channels: [...new Set(input.notify_channels ?? ["internal"])],
    notify_email: clean(input.notify_email),
    notify_slack_webhook: clean(input.notify_slack_webhook),
    notify_webhook_url: clean(input.notify_webhook_url),
  };
}

export function scopeLabel(p: Pick<SlaProfile, "scope_source" | "scope_campaign">): string {
  if (p.scope_source && p.scope_campaign) return `${p.scope_source} · ${p.scope_campaign}`;
  if (p.scope_source) return p.scope_source;
  return "Todas as origens";
}

/** Escolhe o perfil mais específico aplicável a um escopo. */
export function pickProfileForScope(
  profiles: SlaProfile[],
  scope: { rollupKind?: string; source?: string | null; campaign?: string | null } = {},
): SlaProfile | null {
  const kind = scope.rollupKind ?? "daily";
  const candidates = profiles.filter((p) => {
    if (!p.active) return false;
    if (p.rollup_kind !== kind) return false;
    if (p.scope_source && p.scope_source !== scope.source) return false;
    if (p.scope_campaign && p.scope_campaign !== scope.campaign) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  const score = (p: SlaProfile) => (p.scope_source ? 2 : 0) + (p.scope_campaign ? 1 : 0);
  return [...candidates].sort((a, b) => score(b) - score(a))[0];
}
