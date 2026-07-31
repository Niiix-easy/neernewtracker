/**
 * MÓDULO INDEPENDENTE — Export consolidado por período: junta diff,
 * decisões (aceito/revogado), rationale e notas por internal_id em um único
 * arquivo paginado (CSV/JSON). Puro: sem I/O.
 */
import type { DiffRow } from "./security-scan-history";

/**
 * Versão do schema do export consolidado. Incrementar sempre que colunas
 * forem adicionadas/removidas/renomeadas para rastrear compatibilidade.
 * v1: colunas base (diff + decisão + rationale + nota)
 * v2: coluna `schema_version` em cada linha + metadados no JSON
 */
export const CONSOLIDATED_SCHEMA_VERSION = 2;

export type ConsolidatedSchemaInfo = {
  schema_version: number;
  columns: string[];
  compatible_with: number[];
};

export function consolidatedSchemaInfo(): ConsolidatedSchemaInfo {
  return {
    schema_version: CONSOLIDATED_SCHEMA_VERSION,
    columns: CONSOLIDATED_HEADERS.map(String),
    compatible_with: [1, 2],
  };
}

/** true quando um arquivo antigo ainda pode ser lido pelo leitor atual. */
export function isSchemaCompatible(version: number | null | undefined): boolean {
  return consolidatedSchemaInfo().compatible_with.includes(Number(version ?? 1));
}


export type DecisionRef = {
  internal_id: string;
  scanner_name?: string | null;
  decision: "accepted" | "revoked" | "none";
  rationale?: string | null;
  note?: string | null;
  decided_by?: string | null;
  decided_at?: string | null;
};

export type ConsolidatedRow = {
  schema_version: number;
  internal_id: string;
  scanner_name: string;
  finding_name: string;
  change: string;
  before_severity: string;
  after_severity: string;
  before_status: string;
  after_status: string;
  decision: string;
  rationale: string;
  note: string;
  decided_by: string;
  decided_at: string;
};

export type Period = { from?: string | null; to?: string | null };

export function inPeriod(iso: string | null | undefined, period: Period): boolean {
  if (!iso) return !period.from && !period.to ? true : !period.from;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return true;
  if (period.from && t < Date.parse(period.from)) return false;
  if (period.to && t > Date.parse(period.to)) return false;
  return true;
}

/** Junta as linhas de diff com as decisões, filtrando pelo período das decisões. */
export function buildConsolidated(input: {
  diff: DiffRow[];
  decisions: DecisionRef[];
  period?: Period;
  includeUnchanged?: boolean;
}): ConsolidatedRow[] {
  const period = input.period ?? {};
  const byId = new Map<string, DecisionRef>();
  for (const d of input.decisions) {
    const id = (d.internal_id ?? "").trim();
    if (!id) continue;
    if (!inPeriod(d.decided_at, period)) continue;
    const prev = byId.get(id);
    if (!prev || (d.decided_at ?? "") >= (prev.decided_at ?? "")) byId.set(id, d);
  }

  const ids = new Set<string>([...input.diff.map((d) => d.internal_id), ...byId.keys()]);
  const diffById = new Map(input.diff.map((d) => [d.internal_id, d]));

  const rows: ConsolidatedRow[] = [];
  for (const id of ids) {
    const d = diffById.get(id) ?? null;
    const dec = byId.get(id) ?? null;
    if (!input.includeUnchanged && d?.change === "unchanged" && !dec) continue;
    if (!d && !dec) continue;
    rows.push({
      schema_version: CONSOLIDATED_SCHEMA_VERSION,
      internal_id: id,
      scanner_name: dec?.scanner_name ?? "agent_security",
      finding_name: d?.finding_name ?? id,
      change: d?.change ?? "no_diff",
      before_severity: d?.before_severity ?? "",
      after_severity: d?.after_severity ?? "",
      before_status: d?.before_status ?? "",
      after_status: d?.after_status ?? "",
      decision: dec?.decision ?? "none",
      rationale: dec?.rationale ?? "",
      note: dec?.note ?? "",
      decided_by: dec?.decided_by ?? "",
      decided_at: dec?.decided_at ?? "",
    });
  }

  return rows.sort((a, b) => a.internal_id.localeCompare(b.internal_id));
}

export const CONSOLIDATED_HEADERS: Array<keyof ConsolidatedRow> = [
  "schema_version",
  "internal_id",
  "scanner_name",
  "finding_name",
  "change",
  "before_severity",
  "after_severity",
  "before_status",
  "after_status",
  "decision",
  "rationale",
  "note",
  "decided_by",
  "decided_at",
];

function csvCell(v: unknown): string {
  const s = String(v ?? "").replace(/\r?\n/g, " ");
  return /[",;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export type ConsolidatedPage = {
  page: number;
  pageSize: number;
  totalRows: number;
  totalPages: number;
  rows: ConsolidatedRow[];
  hasMore: boolean;
};

export function paginateConsolidated(rows: ConsolidatedRow[], page: number, pageSize: number): ConsolidatedPage {
  const size = Math.min(Math.max(1, Math.floor(pageSize || 200)), 1000);
  const totalPages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(1, Math.floor(page || 1)), totalPages);
  const start = (current - 1) * size;
  return {
    page: current,
    pageSize: size,
    totalRows: rows.length,
    totalPages,
    rows: rows.slice(start, start + size),
    hasMore: current < totalPages,
  };
}

/** CSV da página; o cabeçalho só entra na primeira página (arquivo único). */
export function buildConsolidatedCsv(page: ConsolidatedPage): string {
  const lines: string[] = [];
  if (page.page === 1) lines.push(CONSOLIDATED_HEADERS.join(","));
  for (const r of page.rows) lines.push(CONSOLIDATED_HEADERS.map((h) => csvCell(r[h])).join(","));
  return `${lines.join("\n")}\n`;
}

export function buildConsolidatedJson(
  page: ConsolidatedPage,
  meta: { period?: Period; correlationId: string; baseline?: string | null },
) {
  return {
    schema_version: CONSOLIDATED_SCHEMA_VERSION,
    schema: consolidatedSchemaInfo(),
    generated_at: new Date().toISOString(),
    correlation_id: meta.correlationId,
    baseline: meta.baseline ?? null,
    period: meta.period ?? {},
    page: page.page,
    page_size: page.pageSize,
    total_pages: page.totalPages,
    total_rows: page.totalRows,
    has_more: page.hasMore,
    rows: page.rows,
  };
}

export function consolidatedFileName(period: Period, format: "csv" | "json"): string {
  const from = (period.from ?? "inicio").slice(0, 10);
  const to = (period.to ?? "hoje").slice(0, 10);
  return `security-consolidado_${from}_a_${to}.${format}`;
}
