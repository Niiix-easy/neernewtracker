/**
 * MÓDULO INDEPENDENTE — Exportação paginada de findings por internal_ids e
 * severidade, para evitar timeout quando o volume é grande. Puro: sem I/O.
 */

export type ExportableFinding = {
  internal_id: string;
  scanner_name: string;
  finding_name: string;
  severity: string;
  status: string;
  accepted: boolean;
  accepted_rationale?: string | null;
  note?: string | null;
  handled_at?: string | null;
};

export type PageFilter = {
  internalIds?: string[];
  severities?: string[];
  pageSize?: number;
};

const SEV_ORDER: Record<string, number> = { critical: 0, error: 1, warn: 2, info: 3 };

export const DEFAULT_PAGE_SIZE = 200;
export const MAX_PAGE_SIZE = 1000;

export function clampPageSize(size?: number): number {
  if (!Number.isFinite(size) || !size || size < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(Math.floor(size), MAX_PAGE_SIZE);
}

/** Aplica filtros de internal_id e severidade e ordena por severidade. */
export function applyExportFilter(
  rows: ExportableFinding[],
  filter: PageFilter,
): ExportableFinding[] {
  const ids = new Set((filter.internalIds ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean));
  const sevs = new Set((filter.severities ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean));
  const out = rows.filter((r) => {
    if (ids.size && !ids.has(r.internal_id.toLowerCase())) return false;
    if (sevs.size && !sevs.has((r.severity ?? "").toLowerCase())) return false;
    return true;
  });
  return out.sort((a, b) => {
    const sa = SEV_ORDER[a.severity] ?? 9;
    const sb = SEV_ORDER[b.severity] ?? 9;
    return sa - sb || a.internal_id.localeCompare(b.internal_id);
  });
}

export type ExportPage<T> = {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  rows: T[];
  hasNext: boolean;
};

export function paginate<T>(rows: T[], page: number, pageSize?: number): ExportPage<T> {
  const size = clampPageSize(pageSize);
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const start = (current - 1) * size;
  return {
    page: current,
    pageCount,
    pageSize: size,
    total,
    rows: rows.slice(start, start + size),
    hasNext: current < pageCount,
  };
}

function cell(v: string): string {
  return /[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export const EXPORT_CSV_HEADER = [
  "internal_id",
  "scanner",
  "achado",
  "severidade",
  "status",
  "aceito",
  "rationale",
  "notas",
  "atualizado_em",
].join(",");

/** Gera o CSV de uma página. O cabeçalho só entra na primeira página. */
export function buildPageCsv(page: ExportPage<ExportableFinding>): string {
  const body = page.rows.map((r) =>
    [
      r.internal_id,
      r.scanner_name,
      r.finding_name,
      r.severity,
      r.status,
      r.accepted ? "sim" : "nao",
      r.accepted_rationale ?? "",
      (r.note ?? "").replace(/\r?\n/g, " "),
      r.handled_at ?? "",
    ]
      .map((v) => cell(String(v)))
      .join(","),
  );
  return page.page === 1 ? [EXPORT_CSV_HEADER, ...body].join("\n") : body.join("\n");
}

/** Junta todas as páginas num CSV único, sem repetir cabeçalho. */
export function buildPagedCsv(
  rows: ExportableFinding[],
  filter: PageFilter = {},
): { content: string; pages: number; total: number } {
  const filtered = applyExportFilter(rows, filter);
  const size = clampPageSize(filter.pageSize);
  const pageCount = Math.max(1, Math.ceil(filtered.length / size));
  const parts: string[] = [];
  for (let p = 1; p <= pageCount; p += 1) {
    const chunk = buildPageCsv(paginate(filtered, p, size));
    if (chunk) parts.push(chunk);
  }
  return { content: parts.join("\n"), pages: pageCount, total: filtered.length };
}

export function buildPageJson(
  page: ExportPage<ExportableFinding>,
  meta: { filter: PageFilter; correlationId?: string | null },
) {
  return {
    generated_at: new Date().toISOString(),
    correlation_id: meta.correlationId ?? null,
    filter: {
      internal_ids: meta.filter.internalIds ?? [],
      severities: meta.filter.severities ?? [],
    },
    pagination: {
      page: page.page,
      page_count: page.pageCount,
      page_size: page.pageSize,
      total: page.total,
      has_next: page.hasNext,
    },
    findings: page.rows,
  };
}

export function pagedFilename(ext: "csv" | "json", page: number, now = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `security-findings-p${String(page).padStart(3, "0")}-${stamp}.${ext}`;
}
