/**
 * MÓDULO INDEPENDENTE — navegação de tabelas grandes (lógica pura).
 *
 * Nenhuma dependência de React, banco ou rede. Combina, nesta ordem:
 *   1. busca textual (substring, case-insensitive) em campos escolhidos;
 *   2. ordenação por chave (texto, número ou data ISO) asc/desc;
 *   3. paginação por página/tamanho, com clamp da página.
 *
 * Usado por /admin/retention-runs, /admin/retention-alerts e pela trilha de
 * auditoria dos alertas.
 */

export type SortDir = "asc" | "desc";

export type TableViewOptions<T> = {
  /** Termo de busca livre (aceita vazio/nulo). */
  search?: string | null;
  /** Campos varridos pela busca. */
  searchFields?: Array<keyof T & string>;
  /** Chave de ordenação. */
  sortKey?: (keyof T & string) | null;
  sortDir?: SortDir;
  /** 1-based. */
  page?: number;
  pageSize?: number;
  /** Extrator alternativo de valor para ordenação (ex.: campos calculados). */
  getValue?: (row: T, key: string) => unknown;
};

export type TableViewResult<T> = {
  rows: T[];
  total: number;
  filtered: number;
  page: number;
  pageSize: number;
  pageCount: number;
  from: number;
  to: number;
  hasPrev: boolean;
  hasNext: boolean;
};

const PAGE_SIZES = [10, 25, 50, 100, 200] as const;
export const TABLE_PAGE_SIZES: readonly number[] = PAGE_SIZES;

export function normalizePageSize(size: number | null | undefined): number {
  const n = Number(size);
  if (!Number.isFinite(n)) return 25;
  return PAGE_SIZES.includes(n as (typeof PAGE_SIZES)[number]) ? n : 25;
}

function asText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Date) return v.toISOString();
  try {
    return JSON.stringify(v);
  } catch {
    return "";
  }
}

/** Comparação estável: números numéricos, datas ISO por tempo, resto por texto. */
export function compareValues(a: unknown, b: unknown): number {
  const aNil = a === null || a === undefined || a === "";
  const bNil = b === null || b === undefined || b === "";
  if (aNil && bNil) return 0;
  if (aNil) return 1; // vazios sempre no fim
  if (bNil) return -1;

  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);

  const at = asText(a);
  const bt = asText(b);
  const an = Number(at);
  const bn = Number(bt);
  if (at !== "" && bt !== "" && Number.isFinite(an) && Number.isFinite(bn)) return an - bn;

  const ad = Date.parse(at);
  const bd = Date.parse(bt);
  const looksIso = /^\d{4}-\d{2}-\d{2}/;
  if (looksIso.test(at) && looksIso.test(bt) && Number.isFinite(ad) && Number.isFinite(bd)) {
    return ad - bd;
  }
  return at.localeCompare(bt, "pt-BR", { numeric: true, sensitivity: "base" });
}

export function matchesSearch<T extends Record<string, unknown>>(
  row: T,
  term: string,
  fields?: Array<keyof T & string>,
): boolean {
  const q = term.trim().toLowerCase();
  if (!q) return true;
  const keys = fields && fields.length ? fields : (Object.keys(row) as Array<keyof T & string>);
  return keys.some((k) => asText(row[k]).toLowerCase().includes(q));
}

export function applyTableView<T extends Record<string, unknown>>(
  input: T[] | null | undefined,
  options: TableViewOptions<T> = {},
): TableViewResult<T> {
  const all = Array.isArray(input) ? input : [];
  const term = (options.search ?? "").trim();
  const filteredRows = term ? all.filter((r) => matchesSearch(r, term, options.searchFields)) : all.slice();

  const key = options.sortKey ?? null;
  if (key) {
    const dir = options.sortDir === "asc" ? 1 : -1;
    const read = options.getValue ?? ((row: T, k: string) => (row as Record<string, unknown>)[k]);
    filteredRows.sort((a, b) => compareValues(read(a, key), read(b, key)) * dir);
  }

  const pageSize = Math.max(1, Math.floor(options.pageSize ?? 25));
  const filtered = filteredRows.length;
  const pageCount = Math.max(1, Math.ceil(filtered / pageSize));
  const page = Math.min(Math.max(1, Math.floor(options.page ?? 1)), pageCount);
  const start = (page - 1) * pageSize;
  const rows = filteredRows.slice(start, start + pageSize);

  return {
    rows,
    total: all.length,
    filtered,
    page,
    pageSize,
    pageCount,
    from: filtered === 0 ? 0 : start + 1,
    to: start + rows.length,
    hasPrev: page > 1,
    hasNext: page < pageCount,
  };
}

/** Alterna a direção quando a coluna já está ativa; senão começa em desc. */
export function nextSort(
  current: { key: string | null; dir: SortDir },
  key: string,
): { key: string; dir: SortDir } {
  if (current.key === key) return { key, dir: current.dir === "desc" ? "asc" : "desc" };
  return { key, dir: "desc" };
}

/** Rótulo "1–25 de 340 (de 900 no total)" para o rodapé das tabelas. */
export function rangeLabel(view: Pick<TableViewResult<unknown>, "from" | "to" | "filtered" | "total">): string {
  if (view.filtered === 0) return "Nenhum registro";
  const base = `${view.from}–${view.to} de ${view.filtered}`;
  return view.filtered === view.total ? base : `${base} (filtrados de ${view.total})`;
}
