/**
 * MÓDULO INDEPENDENTE — Preferências de notificação do re-scan de segurança
 * (lógica pura). Define canal (Slack / e-mail / interna), severidade mínima,
 * frequência e janelas de silêncio, e decide se um alerta pode sair agora.
 */

export const RESCAN_FREQUENCIES = ["immediate", "hourly", "daily", "weekly"] as const;
export type RescanFrequency = (typeof RESCAN_FREQUENCIES)[number];

export const RESCAN_SEVERITIES = ["info", "warn", "error", "critical"] as const;
export type RescanSeverity = (typeof RESCAN_SEVERITIES)[number];

export type RescanNotifyPrefs = {
  slack_enabled: boolean;
  slack_webhook_url: string | null;
  email_enabled: boolean;
  email_address: string | null;
  internal_enabled: boolean;
  min_severity: RescanSeverity;
  frequency: RescanFrequency;
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
  quiet_days: number[];
  timezone: string;
  last_notified_at: string | null;
};

export const DEFAULT_RESCAN_PREFS: RescanNotifyPrefs = {
  slack_enabled: false,
  slack_webhook_url: null,
  email_enabled: false,
  email_address: null,
  internal_enabled: true,
  min_severity: "warn",
  frequency: "immediate",
  quiet_hours_start: null,
  quiet_hours_end: null,
  quiet_days: [],
  timezone: "America/Sao_Paulo",
  last_notified_at: null,
};

const SEV_ORDER: Record<RescanSeverity, number> = { info: 0, warn: 1, error: 2, critical: 3 };

const FREQ_MS: Record<RescanFrequency, number> = {
  immediate: 0,
  hourly: 3_600_000,
  daily: 86_400_000,
  weekly: 7 * 86_400_000,
};

export const FREQUENCY_LABELS: Record<RescanFrequency, string> = {
  immediate: "Imediata",
  hourly: "No máximo 1x por hora",
  daily: "Resumo diário",
  weekly: "Resumo semanal",
};

export const SEVERITY_LABELS: Record<RescanSeverity, string> = {
  info: "Informativo",
  warn: "Atenção",
  error: "Erro",
  critical: "Crítico",
};

export const WEEKDAY_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;

const clampHour = (v: unknown): number | null => {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const i = Math.floor(n);
  return i >= 0 && i <= 23 ? i : null;
};

export function normalizeRescanPrefs(row: Partial<RescanNotifyPrefs> | null | undefined): RescanNotifyPrefs {
  const r = row ?? {};
  const sev = (r.min_severity ?? "warn") as RescanSeverity;
  const freq = (r.frequency ?? "immediate") as RescanFrequency;
  return {
    slack_enabled: r.slack_enabled === true,
    slack_webhook_url: r.slack_webhook_url?.trim() ? r.slack_webhook_url.trim() : null,
    email_enabled: r.email_enabled === true,
    email_address: r.email_address?.trim() ? r.email_address.trim() : null,
    internal_enabled: r.internal_enabled !== false,
    min_severity: sev in SEV_ORDER ? sev : "warn",
    frequency: RESCAN_FREQUENCIES.includes(freq) ? freq : "immediate",
    quiet_hours_start: clampHour(r.quiet_hours_start),
    quiet_hours_end: clampHour(r.quiet_hours_end),
    quiet_days: [...new Set((r.quiet_days ?? []).map((d) => Math.floor(Number(d))).filter((d) => d >= 0 && d <= 6))],
    timezone: r.timezone?.trim() ? r.timezone.trim() : "America/Sao_Paulo",
    last_notified_at: r.last_notified_at ?? null,
  };
}

/** Canais ativos, em ordem de preferência. */
export function activeChannels(prefs: RescanNotifyPrefs): Array<"slack" | "email" | "internal"> {
  const out: Array<"slack" | "email" | "internal"> = [];
  if (prefs.slack_enabled && prefs.slack_webhook_url) out.push("slack");
  if (prefs.email_enabled && prefs.email_address) out.push("email");
  if (prefs.internal_enabled) out.push("internal");
  return out;
}

/** Converte um instante para hora/dia-da-semana no fuso configurado. */
export function localParts(at: Date, timezone: string): { hour: number; weekday: number } {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "2-digit",
      hour12: false,
      weekday: "short",
    });
    const parts = fmt.formatToParts(at);
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? at.getUTCHours());
    const wd = parts.find((p) => p.type === "weekday")?.value ?? "";
    const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return { hour: hour % 24, weekday: map[wd] ?? at.getUTCDay() };
  } catch {
    return { hour: at.getUTCHours(), weekday: at.getUTCDay() };
  }
}

export function isQuietTime(prefs: RescanNotifyPrefs, at: Date = new Date()): boolean {
  const { hour, weekday } = localParts(at, prefs.timezone);
  if (prefs.quiet_days.includes(weekday)) return true;
  const s = prefs.quiet_hours_start;
  const e = prefs.quiet_hours_end;
  if (s === null || e === null || s === e) return false;
  return s < e ? hour >= s && hour < e : hour >= s || hour < e;
}

export type NotifyDecision = {
  send: boolean;
  reason: string;
  channels: Array<"slack" | "email" | "internal">;
  nextEligibleAt: string | null;
};

/**
 * Decide se um novo achado pode ser notificado agora, considerando severidade
 * mínima, frequência e silêncios.
 */
export function decideRescanNotification(
  prefs: RescanNotifyPrefs,
  input: { severity: RescanSeverity | string; at?: Date; findings?: number },
): NotifyDecision {
  const at = input.at ?? new Date();
  const channels = activeChannels(prefs);
  const sev = (input.severity as RescanSeverity) in SEV_ORDER ? (input.severity as RescanSeverity) : "warn";

  if ((input.findings ?? 1) <= 0) {
    return { send: false, reason: "sem_achados", channels, nextEligibleAt: null };
  }
  if (!channels.length) {
    return { send: false, reason: "nenhum_canal_ativo", channels, nextEligibleAt: null };
  }
  if (SEV_ORDER[sev] < SEV_ORDER[prefs.min_severity]) {
    return { send: false, reason: "abaixo_da_severidade_minima", channels, nextEligibleAt: null };
  }
  if (isQuietTime(prefs, at)) {
    return { send: false, reason: "janela_de_silencio", channels, nextEligibleAt: null };
  }

  const gap = FREQ_MS[prefs.frequency];
  if (gap > 0 && prefs.last_notified_at) {
    const last = Date.parse(prefs.last_notified_at);
    if (Number.isFinite(last) && at.getTime() - last < gap) {
      return {
        send: false,
        reason: "frequencia_limitada",
        channels,
        nextEligibleAt: new Date(last + gap).toISOString(),
      };
    }
  }

  return { send: true, reason: "ok", channels, nextEligibleAt: null };
}

/** Resumo legível para exibir na tela de configuração. */
export function describePrefs(prefs: RescanNotifyPrefs): string {
  const chans = activeChannels(prefs);
  const quiet =
    prefs.quiet_hours_start !== null && prefs.quiet_hours_end !== null
      ? `silêncio ${String(prefs.quiet_hours_start).padStart(2, "0")}h–${String(prefs.quiet_hours_end).padStart(2, "0")}h`
      : "sem janela de silêncio";
  const days = prefs.quiet_days.length
    ? `, sem alertas em ${prefs.quiet_days.map((d) => WEEKDAY_LABELS[d]).join("/")}`
    : "";
  return `${chans.length ? chans.join(" + ") : "nenhum canal"} · ${SEVERITY_LABELS[prefs.min_severity]}+ · ${FREQUENCY_LABELS[prefs.frequency]} · ${quiet}${days} (${prefs.timezone})`;
}
