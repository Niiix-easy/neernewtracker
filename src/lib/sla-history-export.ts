/**
 * MÓDULO INDEPENDENTE — Exportação CSV/JSON do histórico de SLA.
 *
 * Lógica pura: monta as linhas, serializa em blocos (streaming por página),
 * estima o tamanho final e calcula o progresso. Sem banco, rede ou React.
 * A busca das páginas é injetada pelo chamador (server function existente).
 */
import type { SlaAlertRow } from "@/lib/sla-alerts";
import { rollupKindLabel } from "@/lib/sla-profiles";
import { triggerLabel } from "@/lib/sla-alerts";

export type ExportFormat = "csv" | "json";

/** Tamanho da página usada no streaming da exportação. */
export const EXPORT_PAGE_SIZE = 200;
/** Teto de segurança para não travar o navegador. */
export const EXPORT_MAX_ROWS = 20_000;

export type ExportColumn = { key: string; label: string; value: (r: SlaAlertRow) => string };

export type ExportProgress = {
  fetched: number;
  total: number;
  percent: number;
  bytes: number;
  estimatedBytes: number;
  page: number;
  pages: number;
  done: boolean;
};

export function csvEscape(v: string): string {
  const s = v ?? "";
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvHeader(columns: ExportColumn[]): string {
  return `${columns.map((c) => csvEscape(c.label)).join(",")}\n`;
}

export function csvChunk(rows: SlaAlertRow[], columns: ExportColumn[]): string {
  return rows.map((r) => columns.map((c) => csvEscape(c.value(r))).join(",")).join("\n") + (rows.length ? "\n" : "");
}

export function jsonChunk(rows: SlaAlertRow[], columns: ExportColumn[], isFirst: boolean): string {
  const objs = rows.map((r) => {
    const o: Record<string, string> = {};
    for (const c of columns) o[c.key] = c.value(r);
    return JSON.stringify(o);
  });
  if (objs.length === 0) return "";
  return `${isFirst ? "" : ",\n"}${objs.join(",\n")}`;
}

/** Estima o tamanho final a partir do que já foi serializado. */
export function estimateBytes(bytes: number, fetched: number, total: number): number {
  if (fetched === 0) return 0;
  return Math.round((bytes / fetched) * Math.max(total, fetched));
}

export function humanBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function progressOf(input: {
  fetched: number;
  total: number;
  bytes: number;
  page: number;
  pageSize: number;
  done: boolean;
}): ExportProgress {
  const total = Math.max(input.total, 0);
  const pages = total === 0 ? 1 : Math.ceil(total / input.pageSize);
  return {
    fetched: input.fetched,
    total,
    percent: total === 0 ? (input.done ? 100 : 0) : Math.min(100, Math.round((input.fetched / total) * 100)),
    bytes: input.bytes,
    estimatedBytes: estimateBytes(input.bytes, input.fetched, total),
    page: input.page,
    pages,
    done: input.done,
  };
}

const fmt = (iso: string | null | undefined) => (iso ? new Date(iso).toISOString() : "");

/** Colunas exportadas — os mesmos campos exibidos na tela, incluindo auditoria. */
export function exportColumns(): ExportColumn[] {
  const a = (r: SlaAlertRow, k: string) => String((r as unknown as Record<string, unknown>)[k] ?? "");
  return [
    { key: "id", label: "ID", value: (r) => r.id },
    { key: "profile_name", label: "Perfil", value: (r) => r.profile_name ?? "" },
    { key: "rollup_kind", label: "Tipo", value: (r) => rollupKindLabel(r.rollup_kind) },
    { key: "trigger", label: "Disparo", value: (r) => triggerLabel(r.trigger) },
    { key: "severity", label: "Gravidade", value: (r) => r.severity ?? "" },
    { key: "condition", label: "Condição", value: (r) => r.condition ?? "" },
    { key: "state", label: "Estado", value: (r) => (r.resolved ? "resolvido" : r.acknowledged ? "reconhecido" : "aberto") },
    { key: "created_at", label: "Criado em", value: (r) => fmt(r.created_at) },
    { key: "acknowledged_at", label: "Reconhecido em", value: (r) => fmt(a(r, "acknowledged_at")) },
    { key: "ack_note", label: "Observação do ack", value: (r) => a(r, "ack_note") },
    { key: "ack_actor_email", label: "E-mail (ack)", value: (r) => a(r, "ack_actor_email") },
    { key: "ack_ip", label: "IP (ack)", value: (r) => a(r, "ack_ip") },
    { key: "resolved_at", label: "Resolvido em", value: (r) => fmt(a(r, "resolved_at")) },
    { key: "resolution_note", label: "Observação da resolução", value: (r) => a(r, "resolution_note") },
    { key: "resolve_actor_email", label: "E-mail (resolução)", value: (r) => a(r, "resolve_actor_email") },
    { key: "resolve_ip", label: "IP (resolução)", value: (r) => a(r, "resolve_ip") },
    { key: "timezone", label: "Fuso", value: (r) => a(r, "resolve_timezone") || a(r, "ack_timezone") },
    { key: "action_source", label: "Origem da ação", value: (r) => a(r, "resolve_source") || a(r, "ack_source") },
  ];
}

export type PageFetcher = (page: number, pageSize: number) => Promise<{
  rows: SlaAlertRow[];
  total: number;
  error: string | null;
}>;

export type StreamResult = { content: string; progress: ExportProgress; error: string | null };

/**
 * Percorre as páginas do histórico montando o arquivo em memória por blocos,
 * reportando progresso e permitindo cancelamento cooperativo.
 */
export async function streamSlaHistoryExport(input: {
  format: ExportFormat;
  fetchPage: PageFetcher;
  pageSize?: number;
  maxRows?: number;
  onProgress?: (p: ExportProgress) => void;
  isCanceled?: () => boolean;
}): Promise<StreamResult> {
  const pageSize = input.pageSize ?? EXPORT_PAGE_SIZE;
  const maxRows = input.maxRows ?? EXPORT_MAX_ROWS;
  const columns = exportColumns();
  const parts: string[] = [];
  let bytes = 0;
  let fetched = 0;
  let total = 0;
  let page = 1;
  let first = true;

  const push = (s: string) => {
    if (!s) return;
    parts.push(s);
    bytes += s.length;
  };

  push(input.format === "csv" ? csvHeader(columns) : "[\n");

  for (;;) {
    if (input.isCanceled?.()) {
      return {
        content: "",
        progress: progressOf({ fetched, total, bytes, page, pageSize, done: false }),
        error: "Exportação cancelada.",
      };
    }
    const res = await input.fetchPage(page, pageSize);
    if (res.error)
      return {
        content: "",
        progress: progressOf({ fetched, total, bytes, page, pageSize, done: false }),
        error: res.error,
      };
    total = res.total;
    if (res.rows.length === 0) break;

    push(input.format === "csv" ? csvChunk(res.rows, columns) : jsonChunk(res.rows, columns, first));
    first = false;
    fetched += res.rows.length;
    input.onProgress?.(progressOf({ fetched, total, bytes, page, pageSize, done: false }));

    if (res.rows.length < pageSize || fetched >= Math.min(total || fetched, maxRows)) break;
    page += 1;
  }

  if (input.format === "json") push("\n]\n");
  const progress = progressOf({ fetched, total: total || fetched, bytes, page, pageSize, done: true });
  input.onProgress?.(progress);
  return { content: parts.join(""), progress, error: null };
}

export function exportFilename(format: ExportFormat, correlationId?: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const suffix = correlationId ? `-${correlationId}` : "";
  return `sla-history-${stamp}${suffix}.${format}`;
}

export function mimeFor(format: ExportFormat): string {
  return format === "csv" ? "text/csv;charset=utf-8" : "application/json";
}
