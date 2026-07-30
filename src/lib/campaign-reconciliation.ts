/**
 * MÓDULO INDEPENDENTE — Reconciliação de eventos x agregados.
 *
 * Lógica pura: classificação das diferenças por dia/origem, resumo e colunas
 * de exportação. As consultas ficam na server function do módulo.
 */
import type { CsvColumn } from "@/lib/csv";

export type ReconRow = {
  day: string;
  source: string;
  events_raw: number;
  events_agg: number;
  sessions_raw: number;
  sessions_agg: number;
  events_diff: number;
  sessions_diff: number;
};

export type ReconSeverity = "ok" | "warn" | "critical";

export type ReconRowEvaluated = ReconRow & {
  severity: ReconSeverity;
  driftPct: number;
};

/** Percentual de divergência de eventos em relação ao bruto. */
export function driftPct(row: ReconRow): number {
  const base = row.events_raw || row.events_agg;
  if (!base) return 0;
  return Math.round((Math.abs(row.events_diff) / base) * 10_000) / 100;
}

export function severityFor(row: ReconRow, warnPct = 1, criticalPct = 10): ReconSeverity {
  const d = driftPct(row);
  if (row.events_diff === 0 && row.sessions_diff === 0) return "ok";
  if (d >= criticalPct || row.events_agg === 0) return "critical";
  if (d >= warnPct || row.sessions_diff !== 0) return "warn";
  return "ok";
}

export function evaluateRecon(rows: ReconRow[], warnPct = 1, criticalPct = 10): ReconRowEvaluated[] {
  return rows.map((r) => ({ ...r, severity: severityFor(r, warnPct, criticalPct), driftPct: driftPct(r) }));
}

export type ReconSummary = {
  days: number;
  rows: number;
  ok: number;
  warn: number;
  critical: number;
  eventsRaw: number;
  eventsAgg: number;
  eventsDiff: number;
};

export function summarizeRecon(rows: ReconRowEvaluated[]): ReconSummary {
  const days = new Set(rows.map((r) => r.day)).size;
  return rows.reduce<ReconSummary>(
    (acc, r) => {
      acc.rows += 1;
      acc[r.severity] += 1;
      acc.eventsRaw += r.events_raw;
      acc.eventsAgg += r.events_agg;
      acc.eventsDiff += r.events_diff;
      return acc;
    },
    { days, rows: 0, ok: 0, warn: 0, critical: 0, eventsRaw: 0, eventsAgg: 0, eventsDiff: 0 },
  );
}

/** Dias que precisam de recálculo incremental (com divergência). */
export function daysNeedingRecompute(rows: ReconRowEvaluated[]): string[] {
  return Array.from(new Set(rows.filter((r) => r.severity !== "ok").map((r) => r.day))).sort();
}

export const reconCsvColumns: CsvColumn<ReconRowEvaluated>[] = [
  { key: "day", header: "Dia", value: (r) => r.day },
  { key: "source", header: "Origem", value: (r) => r.source },
  { key: "events_raw", header: "Eventos brutos", value: (r) => r.events_raw },
  { key: "events_agg", header: "Eventos agregados", value: (r) => r.events_agg },
  { key: "events_diff", header: "Diferenca eventos", value: (r) => r.events_diff },
  { key: "sessions_raw", header: "Sessoes brutas", value: (r) => r.sessions_raw },
  { key: "sessions_agg", header: "Sessoes agregadas", value: (r) => r.sessions_agg },
  { key: "sessions_diff", header: "Diferenca sessoes", value: (r) => r.sessions_diff },
  { key: "driftPct", header: "Divergencia %", value: (r) => r.driftPct },
  { key: "severity", header: "Severidade", value: (r) => r.severity },
];
