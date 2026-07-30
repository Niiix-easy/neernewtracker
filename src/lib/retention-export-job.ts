/**
 * MÓDULO INDEPENDENTE — Exportação assíncrona do histórico do retention-cleanup.
 *
 * Lógica pura + runner genérico: pagina `retention_cleanup_runs`, reporta
 * progresso, aceita cancelamento e monta CSV/JSON com os logs estruturados
 * **redigidos** (sem URLs, tokens, e-mails ou ids de usuário).
 * Não conhece Supabase nem React — recebe `fetchPage`.
 */
import type { RetentionRunRow } from "@/lib/retention-metrics";
import { readTraces, summarizeTraces } from "@/lib/retention-trace";
import { toCsv } from "@/lib/csv";

export type RetentionExportFormat = "csv" | "json";
export type RetentionExportStatus = "idle" | "running" | "done" | "canceled" | "error";

export type RetentionExportFilters = {
  from?: string;
  to?: string;
  status?: string;
  source?: string;
  correlationId?: string;
};

export const RETENTION_EXPORT_PAGE_SIZE = 250;
export const RETENTION_EXPORT_MAX_ROWS = 20_000;

export function newRetentionExportJobId(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  return `rethist-${stamp}-${Math.random().toString(36).slice(2, 8)}`;
}

export type RetentionExportJobState = {
  id: string;
  status: RetentionExportStatus;
  format: RetentionExportFormat;
  pages: number;
  fetched: number;
  progressPct: number;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  filename: string | null;
  sizeBytes: number | null;
};

export function initialRetentionExportJob(format: RetentionExportFormat): RetentionExportJobState {
  return {
    id: newRetentionExportJobId(),
    status: "idle",
    format,
    pages: 0,
    fetched: 0,
    progressPct: 0,
    startedAt: null,
    finishedAt: null,
    error: null,
    filename: null,
    sizeBytes: null,
  };
}

export function estimateRetentionProgressPct(
  fetched: number,
  lastPageFull: boolean,
  done: boolean,
  pageSize = RETENTION_EXPORT_PAGE_SIZE,
): number {
  if (done) return 100;
  if (!lastPageFull) return 95;
  const pages = Math.max(1, Math.ceil(fetched / pageSize));
  return Math.min(90, Math.round((1 - 1 / (pages + 1)) * 100));
}

/* ------------------------------ redação ------------------------------ */

const SENSITIVE_KEYS = /(token|secret|key|password|authorization|cookie|email|url|actor|user_id|dsn)/i;

/** Remove valores sensíveis do log estruturado antes de exportar. */
export function redactStructuredLog(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[profundo]";
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") {
    let out = value;
    out = out.replace(/https?:\/\/\S+/gi, "[url redigida]");
    out = out.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email redigido]");
    out = out.replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      "[uuid redigido]",
    );
    out = out.replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[redigido]");
    return out.slice(0, 600);
  }
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => redactStructuredLog(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.test(k) && typeof v === "string" ? "[redigido]" : redactStructuredLog(v, depth + 1);
    }
    return out;
  }
  return null;
}

/** Linha achatada e segura para CSV. */
export function toExportRow(row: RetentionRunRow): Record<string, string | number> {
  const traces = readTraces(row.metrics);
  const stats = summarizeTraces(traces);
  return {
    started_at: row.started_at ?? "",
    finished_at: row.finished_at ?? "",
    status: row.status,
    source: row.source,
    correlation_id: row.correlation_id,
    duration_ms: row.duration_ms ?? 0,
    deleted_total: row.deleted_total ?? 0,
    tables_ok: row.tables_ok ?? 0,
    tables_failed: row.tables_failed ?? 0,
    slowest_table: stats.slowest?.table ?? "",
    slowest_ms: stats.slowest?.durationMs ?? 0,
    bottlenecks: stats.bottlenecks.join("|"),
    error: String(redactStructuredLog(row.error ?? "") as string),
  };
}

export const RETENTION_EXPORT_COLUMNS = [
  "started_at",
  "finished_at",
  "status",
  "source",
  "correlation_id",
  "duration_ms",
  "deleted_total",
  "tables_ok",
  "tables_failed",
  "slowest_table",
  "slowest_ms",
  "bottlenecks",
  "error",
] as const;

export function retentionExportFilename(
  format: RetentionExportFormat,
  filters: RetentionExportFilters,
  now: Date = new Date(),
): string {
  const stamp = now.toISOString().slice(0, 10);
  const parts = [
    "retention-runs",
    filters.status ? filters.status : null,
    filters.source ? filters.source : null,
    filters.from ? `de-${filters.from}` : null,
    filters.to ? `a-${filters.to}` : null,
    stamp,
  ].filter(Boolean);
  return `${parts.join("-").replace(/[^a-z0-9-]+/gi, "-").toLowerCase()}.${format}`;
}

export function buildRetentionExportContent(
  rows: RetentionRunRow[],
  filters: RetentionExportFilters,
  format: RetentionExportFormat,
): { content: string; filename: string; mimeType: string } {
  if (format === "json") {
    const payload = {
      exportedAt: new Date().toISOString(),
      filters,
      total: rows.length,
      redacted: true,
      runs: rows.map((r) => ({
        ...toExportRow(r),
        traces: readTraces(r.metrics),
        trace_stats: summarizeTraces(readTraces(r.metrics)),
        structured_log: redactStructuredLog(r.metrics ?? {}),
      })),
    };
    return {
      content: JSON.stringify(payload, null, 2),
      filename: retentionExportFilename("json", filters),
      mimeType: "application/json",
    };
  }
  return {
    content: toCsv(rows.map(toExportRow), RETENTION_EXPORT_COLUMNS as never),
    filename: retentionExportFilename("csv", filters),
    mimeType: "text/csv;charset=utf-8",
  };
}

/* ------------------------------- runner ------------------------------- */

export type RetentionFetchPage = (args: {
  offset: number;
  limit: number;
}) => Promise<{ rows: RetentionRunRow[]; error: string | null }>;

export type RunRetentionExportArgs = {
  fetchPage: RetentionFetchPage;
  filters: RetentionExportFilters;
  format: RetentionExportFormat;
  pageSize?: number;
  maxRows?: number;
  isCanceled?: () => boolean;
  onProgress?: (s: { pages: number; fetched: number; progressPct: number }) => void;
};

export type RunRetentionExportResult = {
  status: "done" | "canceled" | "error";
  rows: RetentionRunRow[];
  pages: number;
  content: string | null;
  filename: string | null;
  mimeType: string | null
  error: string | null;
};

export async function runRetentionExportJob(
  args: RunRetentionExportArgs,
): Promise<RunRetentionExportResult> {
  const pageSize = Math.max(1, Math.min(args.pageSize ?? RETENTION_EXPORT_PAGE_SIZE, 500));
  const maxRows = args.maxRows ?? RETENTION_EXPORT_MAX_ROWS;
  const rows: RetentionRunRow[] = [];
  let pages = 0;
  const canceled = (): RunRetentionExportResult => ({
    status: "canceled",
    rows,
    pages,
    content: null,
    filename: null,
    mimeType: null,
    error: null,
  });

  for (;;) {
    if (args.isCanceled?.()) return canceled();
    const page = await args.fetchPage({ offset: rows.length, limit: pageSize });
    if (page.error) {
      return { status: "error", rows, pages, content: null, filename: null, mimeType: null, error: page.error };
    }
    const batch = page.rows ?? [];
    rows.push(...batch);
    pages += 1;
    const lastPageFull = batch.length === pageSize;
    args.onProgress?.({
      pages,
      fetched: rows.length,
      progressPct: estimateRetentionProgressPct(rows.length, lastPageFull, false, pageSize),
    });
    if (!lastPageFull || rows.length >= maxRows) break;
  }

  if (args.isCanceled?.()) return canceled();

  const built = buildRetentionExportContent(rows.slice(0, maxRows), args.filters, args.format);
  args.onProgress?.({ pages, fetched: rows.length, progressPct: 100 });
  return {
    status: "done",
    rows,
    pages,
    content: built.content,
    filename: built.filename,
    mimeType: built.mimeType,
    error: null,
  };
}
