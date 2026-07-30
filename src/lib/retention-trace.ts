/**
 * MÓDULO INDEPENDENTE — Tracing por tabela do cron retention-cleanup.
 *
 * Lógica pura: cria spans (início/fim) por tabela, calcula duração, linhas
 * removidas e status, identifica gargalos e monta o bloco `metrics.traces`
 * usado pelo dashboard. Sem banco, rede ou React.
 */

export type TableTrace = {
  table: string;
  /** ISO do início do span. */
  startedAt: string;
  durationMs: number;
  rows: number;
  status: "ok" | "error" | "skipped";
  error: string | null;
};

export type TraceCollector = {
  /** Executa a operação medindo tempo e capturando o resultado. */
  span: <T extends { rows: number; error?: string | null; skipped?: boolean }>(
    table: string,
    fn: () => Promise<T>,
  ) => Promise<T>;
  traces: () => TableTrace[];
};

/** Coletor de spans; registra o trace mesmo quando a operação lança. */
export function createTraceCollector(now: () => number = () => Date.now()): TraceCollector {
  const out: TableTrace[] = [];
  return {
    async span(table, fn) {
      const t0 = now();
      const startedAt = new Date(t0).toISOString();
      try {
        const res = await fn();
        out.push({
          table,
          startedAt,
          durationMs: Math.max(0, now() - t0),
          rows: Math.max(0, Math.trunc(res.rows ?? 0)),
          status: res.skipped ? "skipped" : res.error ? "error" : "ok",
          error: res.error ? String(res.error).slice(0, 300) : null,
        });
        return res;
      } catch (e) {
        out.push({
          table,
          startedAt,
          durationMs: Math.max(0, now() - t0),
          rows: 0,
          status: "error",
          error: (e instanceof Error ? e.message : String(e)).slice(0, 300),
        });
        throw e;
      }
    },
    traces: () => [...out],
  };
}

export type TraceStats = {
  tables: number;
  totalDurationMs: number;
  totalRows: number;
  errors: number;
  slowest: TableTrace | null;
  heaviest: TableTrace | null;
  /** Percentual do tempo total gasto na tabela mais lenta. */
  slowestSharePct: number;
  /** Tabelas que consomem >= 40% do tempo total (gargalos). */
  bottlenecks: string[];
  avgDurationMs: number | null;
};

export function summarizeTraces(traces: TableTrace[]): TraceStats {
  const list = traces ?? [];
  const totalDurationMs = list.reduce((a, t) => a + (t.durationMs || 0), 0);
  const totalRows = list.reduce((a, t) => a + (t.rows || 0), 0);
  const byDuration = [...list].sort((a, b) => b.durationMs - a.durationMs);
  const byRows = [...list].sort((a, b) => b.rows - a.rows);
  const slowest = byDuration[0] ?? null;
  const share = slowest && totalDurationMs > 0 ? (slowest.durationMs / totalDurationMs) * 100 : 0;
  return {
    tables: list.length,
    totalDurationMs,
    totalRows,
    errors: list.filter((t) => t.status === "error").length,
    slowest,
    heaviest: byRows[0] ?? null,
    slowestSharePct: Math.round(share * 10) / 10,
    bottlenecks:
      totalDurationMs > 0
        ? list.filter((t) => t.durationMs / totalDurationMs >= 0.4).map((t) => t.table)
        : [],
    avgDurationMs: list.length ? Math.round(totalDurationMs / list.length) : null,
  };
}

/** Linhas por segundo — ajuda a comparar execuções de tamanhos diferentes. */
export function rowsPerSecond(trace: Pick<TableTrace, "rows" | "durationMs">): number | null {
  if (!trace.durationMs || trace.durationMs <= 0) return null;
  return Math.round((trace.rows / trace.durationMs) * 1000 * 10) / 10;
}

/** Lê os traces persistidos em `metrics` de forma tolerante. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readTraces(metrics: Record<string, any> | null | undefined): TableTrace[] {
  const raw = metrics?.traces;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t) => t && typeof t.table === "string")
    .map((t) => ({
      table: String(t.table),
      startedAt: typeof t.startedAt === "string" ? t.startedAt : new Date(0).toISOString(),
      durationMs: Number.isFinite(t.durationMs) ? Math.trunc(t.durationMs) : 0,
      rows: Number.isFinite(t.rows) ? Math.trunc(t.rows) : 0,
      status: t.status === "error" || t.status === "skipped" ? t.status : "ok",
      error: typeof t.error === "string" ? t.error : null,
    }));
}
