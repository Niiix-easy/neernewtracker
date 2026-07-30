/**
 * MÓDULO INDEPENDENTE — SLA do rollup diário.
 *
 * Lógica pura: agrega as execuções do rollup por dia para calcular atraso
 * médio (SLA), taxa de falhas e um status geral consolidado. Não depende de
 * banco, rede ou React — uma falha aqui não afeta os demais módulos.
 */

export type SlaRunLike = {
  id: string;
  source: string;
  status: string;
  error: string | null;
  rows_upserted: number;
  window_days: number;
  started_at: string;
  finished_at: string | null;
};

export type SlaSettings = {
  /** Horário-alvo (UTC) da execução diária. */
  targetHourUtc: number;
  /** Atraso tolerado, em horas, a partir do horário-alvo. */
  maxDelayHours: number;
  /** Taxa de falhas aceitável (0-100). */
  maxFailureRatePct: number;
};

export const DEFAULT_SLA_SETTINGS: SlaSettings = {
  targetHourUtc: 3,
  maxDelayHours: 2,
  maxFailureRatePct: 20,
};

export type SlaDay = {
  day: string;
  runs: number;
  successes: number;
  failures: number;
  /** Atraso, em horas, do primeiro sucesso em relação ao horário-alvo. */
  delayHours: number | null;
  /** Duração média das execuções do dia, em ms. */
  avgDurationMs: number | null;
  rowsUpserted: number;
  withinSla: boolean;
};

function dayKey(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

function delayFromTarget(iso: string, targetHourUtc: number): number {
  const d = new Date(iso);
  const target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), targetHourUtc, 0, 0);
  return Math.round(((d.getTime() - target) / 3_600_000) * 100) / 100;
}

/** Agrupa as execuções por dia (UTC) calculando atraso e falhas. */
export function buildSlaDays(runs: SlaRunLike[], settings: SlaSettings = DEFAULT_SLA_SETTINGS): SlaDay[] {
  const byDay = new Map<string, SlaRunLike[]>();
  for (const r of runs) {
    if (!r.started_at) continue;
    const k = dayKey(r.started_at);
    const list = byDay.get(k);
    if (list) list.push(r);
    else byDay.set(k, [r]);
  }

  const out: SlaDay[] = [];
  for (const [day, list] of byDay) {
    const sorted = [...list].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
    const successes = sorted.filter((r) => r.status === "success");
    const firstSuccess = successes[0] ?? null;
    const durations = sorted
      .filter((r) => r.finished_at)
      .map((r) => Date.parse(r.finished_at as string) - Date.parse(r.started_at))
      .filter((n) => Number.isFinite(n) && n >= 0);

    const delayHours = firstSuccess ? Math.max(0, delayFromTarget(firstSuccess.started_at, settings.targetHourUtc)) : null;

    out.push({
      day,
      runs: sorted.length,
      successes: successes.length,
      failures: sorted.length - successes.length,
      delayHours,
      avgDurationMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
      rowsUpserted: successes.reduce((a, r) => a + Number(r.rows_upserted ?? 0), 0),
      withinSla: delayHours !== null && delayHours <= settings.maxDelayHours,
    });
  }

  return out.sort((a, b) => (a.day < b.day ? 1 : -1));
}

export type SlaOverallStatus = "ok" | "attention" | "critical" | "unknown";

export type SlaSummary = {
  daysCovered: number;
  daysWithinSla: number;
  slaCompliancePct: number;
  avgDelayHours: number | null;
  worstDelayHours: number | null;
  totalRuns: number;
  totalFailures: number;
  failureRatePct: number;
  avgDurationMs: number | null;
  lastSuccessAt: string | null;
  status: SlaOverallStatus;
  headline: string;
};

/** Resumo único: SLA, taxa de falhas e status geral. */
export function summarizeSla(
  days: SlaDay[],
  runs: SlaRunLike[],
  settings: SlaSettings = DEFAULT_SLA_SETTINGS,
): SlaSummary {
  const totalRuns = runs.length;
  const totalFailures = runs.filter((r) => r.status !== "success").length;
  const failureRatePct = totalRuns ? Math.round((totalFailures / totalRuns) * 10000) / 100 : 0;

  const delays = days.map((d) => d.delayHours).filter((n): n is number => n !== null);
  const avgDelayHours = delays.length
    ? Math.round((delays.reduce((a, b) => a + b, 0) / delays.length) * 100) / 100
    : null;
  const worstDelayHours = delays.length ? Math.max(...delays) : null;

  const durations = days.map((d) => d.avgDurationMs).filter((n): n is number => n !== null);
  const avgDurationMs = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null;

  const daysWithinSla = days.filter((d) => d.withinSla).length;
  const slaCompliancePct = days.length ? Math.round((daysWithinSla / days.length) * 10000) / 100 : 0;

  const successes = runs
    .filter((r) => r.status === "success")
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  const lastSuccessAt = successes[0]?.started_at ?? null;

  let status: SlaOverallStatus = "unknown";
  if (days.length > 0) {
    const breached =
      failureRatePct > settings.maxFailureRatePct ||
      (worstDelayHours !== null && worstDelayHours > settings.maxDelayHours * 3);
    if (breached) status = "critical";
    else if (slaCompliancePct < 100 || failureRatePct > 0) status = "attention";
    else status = "ok";
  }

  const headline =
    status === "unknown"
      ? "Sem execuções registradas na janela."
      : `${slaCompliancePct}% dos dias dentro do SLA · ${failureRatePct}% de falhas · atraso médio ${
          avgDelayHours === null ? "—" : `${avgDelayHours}h`
        }`;

  return {
    daysCovered: days.length,
    daysWithinSla,
    slaCompliancePct,
    avgDelayHours,
    worstDelayHours,
    totalRuns,
    totalFailures,
    failureRatePct,
    avgDurationMs,
    lastSuccessAt,
    status,
    headline,
  };
}

export function slaStatusLabel(status: SlaOverallStatus): string {
  switch (status) {
    case "ok":
      return "Dentro do SLA";
    case "attention":
      return "Atenção";
    case "critical":
      return "Fora do SLA";
    default:
      return "Sem dados";
  }
}

export function formatDurationMs(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m}min ${rest}s` : `${m}min`;
}

/** Colunas usadas na exportação assíncrona (CSV/JSON) do painel de SLA. */
export const slaExportColumns = [
  { key: "day", label: "Dia", value: (d: SlaDay) => d.day },
  { key: "runs", label: "Execuções", value: (d: SlaDay) => d.runs },
  { key: "successes", label: "Sucessos", value: (d: SlaDay) => d.successes },
  { key: "failures", label: "Falhas", value: (d: SlaDay) => d.failures },
  { key: "delayHours", label: "Atraso (h)", value: (d: SlaDay) => d.delayHours },
  { key: "avgDurationMs", label: "Duração média (ms)", value: (d: SlaDay) => d.avgDurationMs },
  { key: "rowsUpserted", label: "Linhas recalculadas", value: (d: SlaDay) => d.rowsUpserted },
  { key: "withinSla", label: "Dentro do SLA", value: (d: SlaDay) => (d.withinSla ? "sim" : "não") },
];
