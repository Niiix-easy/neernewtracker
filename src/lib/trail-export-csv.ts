/**
 * Serialização CSV da trilha de execução e utilitários de paginação
 * server-side do export (lógica pura, testável).
 *
 * O CSV usa BOM UTF-8 e separador `;` para abrir corretamente no Excel
 * em pt-BR, mantendo as mesmas colunas do JSON.
 */

export const TRAIL_CSV_COLUMNS = [
  "correlation_id",
  "created_at",
  "attempt_no",
  "outcome",
  "status_after",
  "kind",
  "source",
  "backoff_ms",
  "next_attempt_at",
  "queue_item_id",
  "error",
] as const;

export type TrailCsvRow = Record<string, unknown>;

/** Escapa um valor para CSV (aspas duplas + neutraliza fórmulas). */
export function csvCell(value: unknown): string {
  if (value == null) return "";
  let s = String(value);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Converte as tentativas em CSV com cabeçalho fixo. */
export function attemptsToCsv(rows: TrailCsvRow[], columns: readonly string[] = TRAIL_CSV_COLUMNS): string {
  const head = columns.map(csvCell).join(";");
  const body = rows.map((r) => columns.map((c) => csvCell(r[c])).join(";"));
  return `\uFEFF${[head, ...body].join("\r\n")}\r\n`;
}

export type ExportRange = { offset: number; limit: number };

/**
 * Normaliza `offset`/`limit` recebidos na querystring, limitando o `limit`
 * ao teto configurado. Paginação server-side evita truncamento silencioso:
 * o cliente baixa apenas o intervalo pedido.
 */
export function parseExportRange(
  params: URLSearchParams,
  maxLimit: number,
  defaultLimit = maxLimit,
): ExportRange {
  const rawOffset = Number(params.get("offset") ?? 0);
  const rawLimit = Number(params.get("limit") ?? defaultLimit);
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), maxLimit) : defaultLimit;
  return { offset, limit };
}

export type ExportFilters = {
  from: string | null;
  to: string | null;
  sources: string[];
  errorTypes: string[];
  search: string | null;
  includeArchive: boolean;
  offset: number;
  limit: number;
  format: "json" | "csv";
};

/** Lê os filtros avançados da querystring para consulta e auditoria. */
export function parseExportFilters(params: URLSearchParams, range: ExportRange): ExportFilters {
  const list = (key: string) =>
    (params.get(key) ?? "")
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean)
      .slice(0, 20);
  return {
    from: params.get("from")?.trim() || null,
    to: params.get("to")?.trim() || null,
    sources: list("sources"),
    errorTypes: list("errorTypes"),
    search: params.get("search")?.trim().slice(0, 200) || null,
    includeArchive: params.get("includeArchive") === "1",
    offset: range.offset,
    limit: range.limit,
    format: params.get("format") === "csv" ? "csv" : "json",
  };
}

/** Texto curto dos filtros aplicados — usado na UI e no relatório. */
export function describeExportFilters(f: ExportFilters): string {
  const parts: string[] = [`formato ${f.format.toUpperCase()}`];
  if (f.from) parts.push(`de ${f.from}`);
  if (f.to) parts.push(`até ${f.to}`);
  if (f.sources.length) parts.push(`origem: ${f.sources.join("/")}`);
  if (f.errorTypes.length) parts.push(`erro: ${f.errorTypes.join("/")}`);
  if (f.search) parts.push(`busca "${f.search}"`);
  parts.push(`intervalo ${f.offset + 1}–${f.offset + f.limit}`);
  if (f.includeArchive) parts.push("inclui arquivo");
  return parts.join(" · ");
}
