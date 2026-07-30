/**
 * MÓDULO INDEPENDENTE — Agendamento de scans de segurança: validação da
 * frequência/janela e cálculo da próxima execução. Puro: sem I/O.
 */

export type ScanFrequency = "hourly" | "every_6h" | "daily" | "weekly";

export const FREQUENCY_LABELS: Record<ScanFrequency, string> = {
  hourly: "A cada hora",
  every_6h: "A cada 6 horas",
  daily: "Diário",
  weekly: "Semanal",
};

export const FREQUENCY_INTERVAL_MS: Record<ScanFrequency, number> = {
  hourly: 60 * 60 * 1000,
  every_6h: 6 * 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
};

export type ScheduleConfig = {
  enabled: boolean;
  frequency: ScanFrequency;
  window_start_hour: number;
  window_end_hour: number;
  timezone: string;
  notify_slack: boolean;
  notify_webhook: boolean;
  notify_internal: boolean;
  webhook_url: string | null;
};

export const DEFAULT_SCHEDULE: ScheduleConfig = {
  enabled: false,
  frequency: "daily",
  window_start_hour: 3,
  window_end_hour: 5,
  timezone: "America/Sao_Paulo",
  notify_slack: true,
  notify_webhook: false,
  notify_internal: true,
  webhook_url: null,
};

export function validateSchedule(cfg: Partial<ScheduleConfig>): string[] {
  const errors: string[] = [];
  const start = cfg.window_start_hour ?? 0;
  const end = cfg.window_end_hour ?? 0;
  if (!Number.isInteger(start) || start < 0 || start > 23)
    errors.push("A hora inicial da janela deve estar entre 0 e 23.");
  if (!Number.isInteger(end) || end < 0 || end > 23)
    errors.push("A hora final da janela deve estar entre 0 e 23.");
  if (Number.isInteger(start) && Number.isInteger(end) && start === end)
    errors.push("A janela precisa ter pelo menos uma hora de duração.");
  if (cfg.frequency && !(cfg.frequency in FREQUENCY_INTERVAL_MS))
    errors.push("Frequência inválida.");
  if (cfg.notify_webhook && !(cfg.webhook_url ?? "").trim())
    errors.push("Informe a URL do webhook para habilitar esse canal.");
  if (cfg.notify_webhook && (cfg.webhook_url ?? "").trim() && !/^https:\/\//i.test(cfg.webhook_url!.trim()))
    errors.push("A URL do webhook precisa usar HTTPS.");
  return errors;
}

/** A janela pode cruzar a meia-noite (ex.: 22 → 4). */
export function isWithinWindow(hour: number, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return true;
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  return hour >= startHour || hour < endHour;
}

function hourInTimezone(date: Date, timezone: string): number {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "numeric",
      hour12: false,
    });
    return Number.parseInt(fmt.format(date), 10) % 24;
  } catch {
    return date.getUTCHours();
  }
}

/**
 * Calcula a próxima execução: soma o intervalo da frequência e avança de hora
 * em hora até cair dentro da janela configurada no fuso do usuário.
 */
export function computeNextRun(input: {
  cfg: Pick<ScheduleConfig, "enabled" | "frequency" | "window_start_hour" | "window_end_hour" | "timezone">;
  lastRunAt?: string | Date | null;
  now?: Date;
}): Date | null {
  const { cfg } = input;
  if (!cfg.enabled) return null;
  const now = input.now ?? new Date();
  const last = input.lastRunAt ? new Date(input.lastRunAt) : null;
  const interval = FREQUENCY_INTERVAL_MS[cfg.frequency] ?? FREQUENCY_INTERVAL_MS.daily;

  let candidate = last ? new Date(last.getTime() + interval) : new Date(now.getTime());
  if (candidate.getTime() < now.getTime()) candidate = new Date(now.getTime());

  candidate.setUTCMinutes(0, 0, 0);
  for (let i = 0; i < 24 * 8; i += 1) {
    const h = hourInTimezone(candidate, cfg.timezone);
    if (isWithinWindow(h, cfg.window_start_hour, cfg.window_end_hour)) return candidate;
    candidate = new Date(candidate.getTime() + 60 * 60 * 1000);
  }
  return candidate;
}

/** Decide se o cron deve rodar agora. */
export function shouldRunNow(input: {
  cfg: Pick<ScheduleConfig, "enabled" | "frequency" | "window_start_hour" | "window_end_hour" | "timezone">;
  lastRunAt?: string | Date | null;
  now?: Date;
}): { run: boolean; reason: string } {
  const now = input.now ?? new Date();
  if (!input.cfg.enabled) return { run: false, reason: "agendamento_desativado" };
  const h = hourInTimezone(now, input.cfg.timezone);
  if (!isWithinWindow(h, input.cfg.window_start_hour, input.cfg.window_end_hour))
    return { run: false, reason: "fora_da_janela" };
  const last = input.lastRunAt ? new Date(input.lastRunAt) : null;
  if (!last) return { run: true, reason: "primeira_execucao" };
  const interval = FREQUENCY_INTERVAL_MS[input.cfg.frequency] ?? FREQUENCY_INTERVAL_MS.daily;
  if (now.getTime() - last.getTime() < interval * 0.95)
    return { run: false, reason: "intervalo_nao_atingido" };
  return { run: true, reason: "intervalo_atingido" };
}

export function describeSchedule(cfg: ScheduleConfig): string {
  if (!cfg.enabled) return "Scans automáticos desativados.";
  const win = `${String(cfg.window_start_hour).padStart(2, "0")}h–${String(
    cfg.window_end_hour,
  ).padStart(2, "0")}h`;
  return `${FREQUENCY_LABELS[cfg.frequency]}, janela ${win} (${cfg.timezone}).`;
}
