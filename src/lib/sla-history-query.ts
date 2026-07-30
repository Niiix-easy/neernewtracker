/**
 * MÓDULO INDEPENDENTE — Consulta paginada do histórico de SLA (lógica pura).
 *
 * Traduz os filtros da tela em parâmetros de consulta (ordenação estável,
 * faixa de linhas e recorte de datas) para que a paginação aconteça no
 * servidor e a tela não trave com períodos grandes.
 */

export const PAGE_SIZES = [25, 50, 100, 200] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export const SORT_KEYS = [
  "handled_at",
  "created_at",
  "severity",
  "profile_name",
] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortDir = "asc" | "desc";

export type HistoryQuery = {
  page: number;
  pageSize: number;
  sortKey: SortKey;
  sortDir: SortDir;
  state: "all" | "acknowledged" | "resolved";
  severity: "all" | "warning" | "critical";
  profile: string;
  search: string;
  from: string;
  to: string;
};

export function defaultHistoryQuery(): HistoryQuery {
  return {
    page: 1,
    pageSize: 50,
    sortKey: "handled_at",
    sortDir: "desc",
    state: "all",
    severity: "all",
    profile: "",
    search: "",
    from: "",
    to: "",
  };
}

export function sortKeyLabel(key: SortKey): string {
  switch (key) {
    case "handled_at":
      return "Tratado em";
    case "created_at":
      return "Alerta aberto em";
    case "severity":
      return "Gravidade";
    case "profile_name":
      return "Perfil";
    default:
      return key;
  }
}

/**
 * Colunas de ordenação no banco. `handled_at` usa `resolved_at` com
 * fallback em `acknowledged_at`; o desempate por `id` garante ordem estável
 * entre páginas (sem repetir nem sumir registros).
 */
export function orderColumns(key: SortKey): string[] {
  switch (key) {
    case "handled_at":
      return ["resolved_at", "acknowledged_at", "created_at", "id"];
    case "created_at":
      return ["created_at", "id"];
    case "severity":
      return ["severity", "created_at", "id"];
    case "profile_name":
      return ["profile_name", "created_at", "id"];
    default:
      return ["created_at", "id"];
  }
}

export function clampPage(page: number, total: number, pageSize: number): number {
  const pages = totalPages(total, pageSize);
  if (!Number.isFinite(page) || page < 1) return 1;
  return Math.min(Math.max(1, Math.trunc(page)), pages);
}

export function totalPages(total: number, pageSize: number): number {
  if (pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}

/** Faixa inclusiva de linhas (`.range(from, to)` do PostgREST). */
export function rangeFor(page: number, pageSize: number): { from: number; to: number } {
  const p = Number.isFinite(page) && page > 0 ? Math.trunc(page) : 1;
  const size = Number.isFinite(pageSize) && pageSize > 0 ? Math.trunc(pageSize) : 50;
  const from = (p - 1) * size;
  return { from, to: from + size - 1 };
}

export function isoBounds(from: string, to: string): { fromIso: string | null; toIso: string | null } {
  const valid = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
  return {
    fromIso: valid(from) ? `${from}T00:00:00.000Z` : null,
    toIso: valid(to) ? `${to}T23:59:59.999Z` : null,
  };
}

/** Termo de busca preparado para `ilike` (escapa curingas do PostgREST). */
export function searchPattern(search: string): string | null {
  const t = search.trim();
  if (!t) return null;
  return `%${t.replace(/[%,()]/g, " ")}%`;
}

export function pageLabel(page: number, total: number, pageSize: number): string {
  if (total === 0) return "Nenhum registro";
  const { from } = rangeFor(page, pageSize);
  const start = from + 1;
  const end = Math.min(from + pageSize, total);
  return `${start}–${end} de ${total}`;
}
