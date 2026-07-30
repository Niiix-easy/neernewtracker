/**
 * MÓDULO INDEPENDENTE — Rollup Health (Campaign Intelligence).
 *
 * Lógica pura de avaliação da saúde do rollup diário de `campaign_metrics`:
 * detecta falhas (última execução com erro) e atrasos (nenhuma execução bem
 * sucedida dentro da janela configurada). Não depende de banco, rede ou React,
 * o que permite testar e evoluir este módulo sem afetar os demais.
 */

export type RollupRunLike = {
  id: string;
  source: string;
  status: string;
  error: string | null;
  rows_upserted: number;
  window_days: number;
  started_at: string;
  finished_at: string | null;
};

export type RollupHealthSettings = {
  max_delay_hours: number;
  auto_requeue: boolean;
  requeue_window_days: number;
};

export const DEFAULT_ROLLUP_HEALTH_SETTINGS: RollupHealthSettings = {
  max_delay_hours: 26,
  auto_requeue: true,
  requeue_window_days: 7,
};

export type RollupHealth = {
  /** "ok" | "delay" | "failure" | "unknown" */
  status: "ok" | "delay" | "failure" | "unknown";
  lastRun: RollupRunLike | null;
  lastSuccessAt: string | null;
  delayHours: number | null;
  detail: string | null;
  /** Sugere reenfileirar (falha ou atraso com auto_requeue ligado). */
  shouldRequeue: boolean;
};

export function hoursBetween(fromIso: string | null, now: Date): number | null {
  if (!fromIso) return null;
  const t = Date.parse(fromIso);
  if (Number.isNaN(t)) return null;
  return Math.round(((now.getTime() - t) / 3_600_000) * 100) / 100;
}

/**
 * Avalia a saúde a partir do histórico (mais recente primeiro ou não — a
 * ordenação é feita aqui) e das configurações de limite.
 */
export function evaluateRollupHealth(
  runs: RollupRunLike[],
  settings: RollupHealthSettings = DEFAULT_ROLLUP_HEALTH_SETTINGS,
  now: Date = new Date(),
): RollupHealth {
  const sorted = [...runs].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  const lastRun = sorted[0] ?? null;
  const lastSuccess = sorted.find((r) => r.status === "success") ?? null;
  const lastSuccessAt = lastSuccess?.started_at ?? null;
  const delayHours = hoursBetween(lastSuccessAt, now);

  if (!lastRun) {
    return {
      status: "unknown",
      lastRun: null,
      lastSuccessAt: null,
      delayHours: null,
      detail: "Nenhuma execução registrada até agora.",
      shouldRequeue: settings.auto_requeue,
    };
  }

  if (lastRun.status === "error") {
    return {
      status: "failure",
      lastRun,
      lastSuccessAt,
      delayHours,
      detail: lastRun.error ?? "Falha sem detalhe registrado.",
      shouldRequeue: settings.auto_requeue,
    };
  }

  if (delayHours === null || delayHours > settings.max_delay_hours) {
    return {
      status: "delay",
      lastRun,
      lastSuccessAt,
      delayHours,
      detail:
        delayHours === null
          ? "Nenhuma execução bem-sucedida registrada."
          : `Último sucesso há ${delayHours}h (limite ${settings.max_delay_hours}h).`,
      shouldRequeue: settings.auto_requeue,
    };
  }

  return {
    status: "ok",
    lastRun,
    lastSuccessAt,
    delayHours,
    detail: null,
    shouldRequeue: false,
  };
}

export function rollupHealthLabel(status: RollupHealth["status"]): string {
  switch (status) {
    case "ok":
      return "Saudável";
    case "delay":
      return "Atrasado";
    case "failure":
      return "Falha";
    default:
      return "Sem dados";
  }
}
