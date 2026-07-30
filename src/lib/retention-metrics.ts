/**
 * MÓDULO INDEPENDENTE — Logs estruturados e métricas do cron de retenção.
 *
 * Lógica pura: transforma o resumo bruto do cleanup em métricas por tabela,
 * classifica o status da execução, monta a linha de log estruturado (JSON) e
 * a linha para `retention_cleanup_runs`. Também agrega o histórico para o
 * dashboard. Sem banco, rede ou React.
 */

export type RetentionSummary = Record<string, number>;

export type TableMetric = {
  table: string;
  deleted: number;
  ok: boolean;
};

export type RunStatus = "success" | "partial" | "error" | "skipped";

export type RetentionRunRow = {
  id: string;
  correlation_id: string;
  source: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  duration_ms: number;
  deleted_total: number;
  tables_ok: number;
  tables_failed: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metrics: Record<string, any> | null;
  error: string | null;
  actor_id: string | null;
  created_at: string;
};

/** Gera um correlation id legível e único por execução. */
export function newRetentionCorrelationId(source: string, now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 8);
  return `ret-${source}-${stamp}-${rand}`;
}

/**
 * Converte o resumo do cleanup em métricas por tabela.
 * Convenção do runner: `-1` significa falha naquela tabela.
 */
export function toTableMetrics(summary: RetentionSummary): TableMetric[] {
  return Object.entries(summary ?? {})
    .filter(([table]) => table !== "skipped")
    .map(([table, value]) => ({
      table,
      deleted: value < 0 ? 0 : Math.trunc(value),
      ok: value >= 0,
    }));
}

export function classifyRun(summary: RetentionSummary, error?: string | null): RunStatus {
  if (error) return "error";
  if (summary && summary.skipped) return "skipped";
  const metrics = toTableMetrics(summary);
  if (!metrics.length) return "skipped";
  const failed = metrics.filter((m) => !m.ok).length;
  if (failed === 0) return "success";
  if (failed === metrics.length) return "error";
  return "partial";
}

export type RunContext = {
  source: "cron" | "manual";
  correlationId: string;
  startedAt: string;
  durationMs: number;
  actorId?: string | null;
  error?: string | null;
};

/** Linha pronta para o insert em `retention_cleanup_runs`. */
export function buildRetentionRunRow(summary: RetentionSummary, ctx: RunContext): Record<string, unknown> {
  const metrics = toTableMetrics(summary);
  const status = classifyRun(summary, ctx.error);
  const durationMs = Math.max(0, Math.trunc(ctx.durationMs || 0));
  return {
    correlation_id: ctx.correlationId,
    source: ctx.source,
    status,
    started_at: ctx.startedAt,
    finished_at: new Date(new Date(ctx.startedAt).getTime() + durationMs).toISOString(),
    duration_ms: durationMs,
    deleted_total: metrics.reduce((a, m) => a + m.deleted, 0),
    tables_ok: metrics.filter((m) => m.ok).length,
    tables_failed: metrics.filter((m) => !m.ok).length,
    metrics: {
      tables: metrics,
      raw: summary ?? {},
    },
    error: ctx.error ? String(ctx.error).slice(0, 600) : null,
    actor_id: ctx.actorId ?? null,
  };
}

/** Log estruturado (uma linha JSON) para os logs do servidor. */
export function retentionLogLine(summary: RetentionSummary, ctx: RunContext): string {
  const row = buildRetentionRunRow(summary, ctx) as any;
  return JSON.stringify({
    evt: "retention_cleanup",
    correlation_id: row.correlation_id,
    source: row.source,
    status: row.status,
    duration_ms: row.duration_ms,
    deleted_total: row.deleted_total,
    tables_ok: row.tables_ok,
    tables_failed: row.tables_failed,
    tables: (row.metrics?.tables ?? []).reduce(
      (acc: Record<string, number>, m: TableMetric) => ({ ...acc, [m.table]: m.ok ? m.deleted : -1 }),
      {},
    ),
    error: row.error,
    at: new Date().toISOString(),
  });
}

/** Agregados do histórico para o dashboard. */
export function summarizeRetentionRuns(rows: RetentionRunRow[]): {
  total: number;
  success: number;
  partial: number;
  errors: number;
  skipped: number;
  deletedTotal: number;
  failureRatePct: number;
  avgDurationMs: number | null;
  lastRunAt: string | null;
  lastStatus: string | null;
} {
  const total = rows.length;
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const errors = count("error");
  const partial = count("partial");
  const durations = rows.map((r) => r.duration_ms).filter((d) => typeof d === "number" && d >= 0);
  return {
    total,
    success: count("success"),
    partial,
    errors,
    skipped: count("skipped"),
    deletedTotal: rows.reduce((a, r) => a + (r.deleted_total ?? 0), 0),
    failureRatePct: total ? Math.round(((errors + partial) / total) * 1000) / 10 : 0,
    avgDurationMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
    lastRunAt: rows[0]?.started_at ?? null,
    lastStatus: rows[0]?.status ?? null,
  };
}

export function retentionStatusLabel(status: string): string {
  switch (status) {
    case "success":
      return "Sucesso";
    case "partial":
      return "Parcial";
    case "error":
      return "Erro";
    case "skipped":
      return "Ignorado";
    default:
      return status;
  }
}
