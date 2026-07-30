/**
 * MÓDULO INDEPENDENTE — Exportação (CSV/JSON) do tracing por tabela do
 * retention-cleanup, junto com as métricas por execução.
 *
 * Lógica pura (sem banco/rede/React): achata os spans de cada run em linhas,
 * calcula linhas/segundo e participação no tempo total e serializa em CSV/JSON
 * para auditoria de gargalos fora do dashboard.
 */
import type { RetentionRunRow } from "@/lib/retention-metrics";
import { readTraces, rowsPerSecond, summarizeTraces, type TableTrace } from "@/lib/retention-trace";

export type TraceExportFormat = "csv" | "json";

export type TraceExportRow = {
  run_id: string;
  correlation_id: string;
  run_status: string;
  source: string;
  started_at: string;
  run_duration_ms: number;
  table: string;
  table_started_at: string;
  duration_ms: number;
  rows: number;
  status: string;
  rows_per_second: number | null;
  share_pct: number;
  bottleneck: boolean;
  error: string | null;
};

/** Achata os traces de uma execução em linhas de auditoria. */
export function traceRowsForRun(run: RetentionRunRow): TraceExportRow[] {
  const traces: TableTrace[] = readTraces(run.metrics as Record<string, unknown> | null);
  if (!traces.length) return [];
  const stats = summarizeTraces(traces);
  return traces.map((t) => ({
    run_id: run.id,
    correlation_id: run.correlation_id,
    run_status: run.status,
    source: run.source,
    started_at: run.started_at,
    run_duration_ms: run.duration_ms ?? 0,
    table: t.table,
    table_started_at: t.startedAt,
    duration_ms: t.durationMs,
    rows: t.rows,
    status: t.status,
    rows_per_second: rowsPerSecond(t),
    share_pct:
      stats.totalDurationMs > 0 ? Math.round((t.durationMs / stats.totalDurationMs) * 1000) / 10 : 0,
    bottleneck: stats.bottlenecks.includes(t.table),
    error: t.error,
  }));
}

export function traceRowsForRuns(runs: RetentionRunRow[]): TraceExportRow[] {
  return (runs ?? []).flatMap((r) => traceRowsForRun(r));
}

export type TraceAggregate = {
  table: string;
  runs: number;
  totalDurationMs: number;
  avgDurationMs: number;
  totalRows: number;
  errors: number;
  bottleneckRuns: number;
};

/** Agregado por tabela — mostra qual tabela é o gargalo recorrente. */
export function aggregateByTable(rows: TraceExportRow[]): TraceAggregate[] {
  const map = new Map<string, TraceExportRow[]>();
  for (const r of rows ?? []) map.set(r.table, [...(map.get(r.table) ?? []), r]);
  return [...map.entries()]
    .map(([table, list]) => {
      const totalDurationMs = list.reduce((a, r) => a + r.duration_ms, 0);
      return {
        table,
        runs: new Set(list.map((r) => r.run_id)).size,
        totalDurationMs,
        avgDurationMs: list.length ? Math.round(totalDurationMs / list.length) : 0,
        totalRows: list.reduce((a, r) => a + r.rows, 0),
        errors: list.filter((r) => r.status === "error").length,
        bottleneckRuns: list.filter((r) => r.bottleneck).length,
      };
    })
    .sort((a, b) => b.totalDurationMs - a.totalDurationMs);
}

const CSV_HEADER = [
  "run_id",
  "correlation_id",
  "run_status",
  "source",
  "started_at",
  "run_duration_ms",
  "table",
  "table_started_at",
  "duration_ms",
  "rows",
  "status",
  "rows_per_second",
  "share_pct",
  "bottleneck",
  "error",
] as const;

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function traceRowsToCsv(rows: TraceExportRow[]): string {
  const lines = [CSV_HEADER.join(",")];
  for (const r of rows ?? []) {
    lines.push(CSV_HEADER.map((k) => csvCell((r as Record<string, unknown>)[k])).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function buildTraceExport(
  runs: RetentionRunRow[],
  format: TraceExportFormat,
  meta: { correlationId: string; generatedAt?: string } = { correlationId: "trace-export" },
): { content: string; filename: string; mimeType: string; rows: number } {
  const rows = traceRowsForRuns(runs);
  const generatedAt = meta.generatedAt ?? new Date().toISOString();
  const stamp = generatedAt.replace(/[:.]/g, "-");
  if (format === "csv") {
    return {
      content: traceRowsToCsv(rows),
      filename: `retention-traces-${meta.correlationId}-${stamp}.csv`,
      mimeType: "text/csv;charset=utf-8",
      rows: rows.length,
    };
  }
  const payload = {
    kind: "retention_table_traces",
    generated_at: generatedAt,
    correlation_id: meta.correlationId,
    runs: runs.length,
    trace_rows: rows.length,
    aggregates: aggregateByTable(rows),
    rows,
  };
  return {
    content: `${JSON.stringify(payload, null, 2)}\n`,
    filename: `retention-traces-${meta.correlationId}-${stamp}.json`,
    mimeType: "application/json",
    rows: rows.length,
  };
}
