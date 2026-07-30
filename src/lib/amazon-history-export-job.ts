/**
 * MÓDULO INDEPENDENTE — Job de exportação assíncrona do histórico
 * "Testar conexão" da Amazon (períodos grandes).
 *
 * Lógica pura + runner genérico: pagina o histórico em blocos, reporta
 * progresso, aceita cancelamento e devolve o conteúdo pronto para download
 * (CSV ou JSON). Não conhece Supabase nem React — recebe `fetchPage`.
 */
import type { ConnectionTestRow } from "@/lib/marketplace-connection-tests";
import {
  TEST_HISTORY_COLUMNS,
  buildTestHistoryJson,
  testHistoryFilename,
  type TestHistoryFilters,
} from "@/lib/amazon-test-history";
import { toCsv } from "@/lib/csv";

export type ExportJobStatus = "idle" | "running" | "done" | "canceled" | "error";

export type ExportJobState = {
  id: string;
  status: ExportJobStatus;
  format: "csv" | "json";
  pages: number;
  fetched: number;
  progressPct: number;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  filename: string | null;
  sizeBytes: number | null;
};

export const EXPORT_PAGE_SIZE = 500;
export const EXPORT_MAX_ROWS = 50_000;

export function newExportJobId(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  return `amzhist-${stamp}-${Math.random().toString(36).slice(2, 8)}`;
}

export function initialExportJob(format: "csv" | "json"): ExportJobState {
  return {
    id: newExportJobId(),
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

/**
 * Progresso estimado: sem total conhecido usamos uma curva assintótica
 * (nunca chega a 100% antes do fim) para dar feedback contínuo.
 */
export function estimateProgressPct(fetched: number, lastPageFull: boolean, done: boolean): number {
  if (done) return 100;
  if (!lastPageFull) return 95;
  const pages = Math.max(1, Math.ceil(fetched / EXPORT_PAGE_SIZE));
  return Math.min(90, Math.round((1 - 1 / (pages + 1)) * 100));
}

export type FetchPage = (args: {
  offset: number;
  limit: number;
}) => Promise<{ rows: ConnectionTestRow[]; error: string | null }>;

export type RunExportArgs = {
  fetchPage: FetchPage;
  filters: TestHistoryFilters;
  format: "csv" | "json";
  pageSize?: number;
  maxRows?: number;
  isCanceled?: () => boolean;
  onProgress?: (state: { pages: number; fetched: number; progressPct: number }) => void;
};

export type RunExportResult = {
  status: "done" | "canceled" | "error";
  rows: ConnectionTestRow[];
  pages: number;
  content: string | null;
  filename: string | null;
  mimeType: string | null;
  error: string | null;
};

/** Monta o conteúdo final do arquivo a partir das linhas coletadas. */
export function buildExportContent(
  rows: ConnectionTestRow[],
  filters: TestHistoryFilters,
  format: "csv" | "json",
): { content: string; filename: string; mimeType: string } {
  if (format === "json") {
    return {
      content: JSON.stringify(buildTestHistoryJson(rows, filters), null, 2),
      filename: testHistoryFilename("json", filters),
      mimeType: "application/json",
    };
  }
  return {
    content: toCsv(rows, TEST_HISTORY_COLUMNS as never),
    filename: testHistoryFilename("csv", filters),
    mimeType: "text/csv;charset=utf-8",
  };
}

/** Executa o job: pagina, reporta progresso e respeita cancelamento. */
export async function runAmazonHistoryExportJob(args: RunExportArgs): Promise<RunExportResult> {
  const pageSize = Math.max(1, Math.min(args.pageSize ?? EXPORT_PAGE_SIZE, 2000));
  const maxRows = args.maxRows ?? EXPORT_MAX_ROWS;
  const rows: ConnectionTestRow[] = [];
  let pages = 0;

  for (;;) {
    if (args.isCanceled?.()) {
      return { status: "canceled", rows, pages, content: null, filename: null, mimeType: null, error: null };
    }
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
      progressPct: estimateProgressPct(rows.length, lastPageFull, false),
    });
    if (!lastPageFull || rows.length >= maxRows) break;
  }

  if (args.isCanceled?.()) {
    return { status: "canceled", rows, pages, content: null, filename: null, mimeType: null, error: null };
  }

  const built = buildExportContent(rows.slice(0, maxRows), args.filters, args.format);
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
