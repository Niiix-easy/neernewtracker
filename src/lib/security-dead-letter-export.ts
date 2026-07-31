/**
 * MÓDULO INDEPENDENTE — Exportação paginada (CSV/JSON) dos dead-letters e
 * seleção em lote para reprocessamento. Puro: sem I/O.
 *
 * Filtros suportados: correlation id, internal_id, intervalo de datas e
 * status atual do grupo (aberto/recuperado).
 */
import type { DeadLetterGroup, DeadLetterRow } from "./security-dead-letters";

/** Versão do schema do arquivo exportado (para rastrear compatibilidade). */
export const DEAD_LETTER_SCHEMA_VERSION = 1;

export type DeadLetterFilter = {
  correlationId?: string | null;
  internalId?: string | null;
  from?: string | null;
  to?: string | null;
  /** "open" = ainda não recuperado, "recovered" = já reprocessado com sucesso. */
  status?: "all" | "open" | "recovered" | null;
};

export type DeadLetterExportRow = {
  schema_version: number;
  correlation_id: string;
  kind: string;
  channel: string;
  status: string;
  attempt: number;
  http_status: string;
  error: string;
  target: string;
  internal_ids: string;
  created_at: string;
  group_status: string;
};

function ts(iso: string | null | undefined): number {
  const t = Date.parse(String(iso ?? ""));
  return Number.isFinite(t) ? t : NaN;
}

function inRange(iso: string | null | undefined, from?: string | null, to?: string | null): boolean {
  const t = ts(iso);
  if (!Number.isFinite(t)) return true;
  if (from) {
    const f = ts(from);
    if (Number.isFinite(f) && t < f) return false;
  }
  if (to) {
    const e = ts(to);
    if (Number.isFinite(e) && t > e) return false;
  }
  return true;
}

function rowInternalIds(row: DeadLetterRow): string[] {
  const raw = (row as unknown as { internal_ids?: unknown }).internal_ids;
  return Array.isArray(raw) ? raw.map((v) => String(v)) : [];
}

/** Aplica todos os filtros, devolvendo os grupos com apenas as linhas válidas. */
export function filterDeadLetterGroups(
  groups: DeadLetterGroup[],
  filter: DeadLetterFilter = {},
): DeadLetterGroup[] {
  const corr = (filter.correlationId ?? "").trim().toLowerCase();
  const internal = (filter.internalId ?? "").trim().toLowerCase();
  const status = filter.status ?? "all";

  const out: DeadLetterGroup[] = [];
  for (const g of groups) {
    if (corr && !g.correlation_id.toLowerCase().includes(corr)) continue;
    if (status === "open" && g.recovered) continue;
    if (status === "recovered" && !g.recovered) continue;

    const rows = g.rows.filter((r) => {
      if (!inRange(r.created_at, filter.from, filter.to)) return false;
      if (internal && !rowInternalIds(r).some((id) => id.toLowerCase().includes(internal))) return false;
      return true;
    });
    if (rows.length === 0) continue;
    out.push({ ...g, rows });
  }
  return out;
}

/** Achata os grupos filtrados em linhas planas de export. */
export function buildDeadLetterRows(groups: DeadLetterGroup[]): DeadLetterExportRow[] {
  const rows: DeadLetterExportRow[] = [];
  for (const g of groups) {
    for (const r of g.rows) {
      rows.push({
        schema_version: DEAD_LETTER_SCHEMA_VERSION,
        correlation_id: g.correlation_id,
        kind: r.kind ?? g.kind,
        channel: r.channel,
        status: String(r.status ?? ""),
        attempt: Number(r.attempt) || 1,
        http_status: r.http_status == null ? "" : String(r.http_status),
        error: r.error ?? "",
        target: (r as unknown as { target?: string | null }).target ?? "",
        internal_ids: rowInternalIds(r).join("|"),
        created_at: r.created_at,
        group_status: g.recovered ? "recovered" : "open",
      });
    }
  }
  return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export const DEAD_LETTER_HEADERS: Array<keyof DeadLetterExportRow> = [
  "schema_version",
  "correlation_id",
  "kind",
  "channel",
  "status",
  "attempt",
  "http_status",
  "error",
  "target",
  "internal_ids",
  "created_at",
  "group_status",
];

export type DeadLetterPage = {
  rows: DeadLetterExportRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
};

export function paginateDeadLetters(rows: DeadLetterExportRow[], page = 1, pageSize = 500): DeadLetterPage {
  const size = Math.min(Math.max(Math.floor(pageSize) || 500, 1), 5000);
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(Math.floor(page) || 1, 1), totalPages);
  const start = (current - 1) * size;
  return {
    rows: rows.slice(start, start + size),
    page: current,
    pageSize: size,
    total,
    totalPages,
    hasMore: current < totalPages,
  };
}

function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function deadLettersToCsv(rows: DeadLetterExportRow[], includeHeader = true): string {
  const head = DEAD_LETTER_HEADERS.map((h) => csvCell(h)).join(",");
  const body = rows.map((r) => DEAD_LETTER_HEADERS.map((h) => csvCell(r[h])).join(",")).join("\n");
  return includeHeader ? `${head}\n${body}\n` : `${body}\n`;
}

export function deadLettersToJson(page: DeadLetterPage, filter: DeadLetterFilter): string {
  return JSON.stringify(
    {
      schema_version: DEAD_LETTER_SCHEMA_VERSION,
      generated_at: new Date().toISOString(),
      filter,
      page: page.page,
      page_size: page.pageSize,
      total: page.total,
      total_pages: page.totalPages,
      rows: page.rows,
    },
    null,
    2,
  );
}

/* ------------------------------------------------------------------ */
/* Seleção em lote para reprocessamento                                 */
/* ------------------------------------------------------------------ */

export type BulkReplaySelection = {
  correlationIds: string[];
  groups: DeadLetterGroup[];
  totalRows: number;
  summary: string;
};

/**
 * Escolhe quais correlation ids serão reprocessados a partir de faixa de
 * timestamps e/ou status atual, respeitando um teto de segurança.
 */
export function selectDeadLettersForReplay(
  groups: DeadLetterGroup[],
  filter: DeadLetterFilter & { max?: number } = {},
): BulkReplaySelection {
  const max = Math.min(Math.max(Math.floor(filter.max ?? 25) || 25, 1), 100);
  const matched = filterDeadLetterGroups(groups, { ...filter, status: filter.status ?? "open" });
  const limited = matched.slice(0, max);
  const totalRows = limited.reduce((n, g) => n + g.rows.length, 0);
  return {
    correlationIds: limited.map((g) => g.correlation_id),
    groups: limited,
    totalRows,
    summary:
      limited.length === 0
        ? "Nenhum dead-letter corresponde aos filtros."
        : `${limited.length} correlation id(s) e ${totalRows} entrega(s) selecionada(s)` +
          (matched.length > limited.length ? ` (limitado a ${max} de ${matched.length}).` : "."),
  };
}
