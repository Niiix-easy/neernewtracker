/**
 * MÓDULO INDEPENDENTE — Exportação assíncrona dos painéis operacionais
 * (SLA, histórico de envios e trilha de retentativas).
 *
 * Gera CSV/JSON em blocos, reportando progresso, permitindo cancelamento
 * e devolvendo o conteúdo pronto para download. Lógica pura (sem React/DOM).
 */

export type OpsExportFormat = "csv" | "json";

export type OpsExportProgress = {
  processed: number;
  total: number;
  pct: number;
  phase: "preparando" | "gerando" | "finalizando" | "concluido" | "cancelado";
};

export type OpsExportResult = {
  content: string;
  mime: string;
  filename: string;
  rows: number;
  durationMs: number;
  canceled: boolean;
};

export type OpsExportOptions<T> = {
  rows: T[];
  format: OpsExportFormat;
  /** Prefixo do arquivo, ex.: "sla", "envios", "retentativas". */
  name: string;
  /** Cabeçalhos do CSV, na ordem desejada. */
  columns: { key: string; label: string; value: (row: T) => unknown }[];
  chunkSize?: number;
  onProgress?: (p: OpsExportProgress) => void;
  signal?: { aborted: boolean };
  /** Injetável para testes determinísticos. */
  now?: () => number;
  /** Pausa entre blocos (permite a UI respirar). */
  yieldFn?: () => Promise<void>;
};

export function csvEscape(v: unknown): string {
  return `"${String(v ?? "").replace(/"/g, '""')}"`;
}

export function opsExportFilename(name: string, format: OpsExportFormat, date = new Date()): string {
  const stamp = date.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `${name}-${stamp}.${format}`;
}

/** Executa a exportação em blocos, reportando progresso a cada bloco. */
export async function runOpsExport<T>(opts: OpsExportOptions<T>): Promise<OpsExportResult> {
  const {
    rows,
    format,
    name,
    columns,
    chunkSize = 200,
    onProgress,
    signal,
    now = () => Date.now(),
    yieldFn = async () => {},
  } = opts;

  const startedAt = now();
  const total = rows.length;
  const emit = (processed: number, phase: OpsExportProgress["phase"]) =>
    onProgress?.({
      processed,
      total,
      pct: total === 0 ? 100 : Math.min(100, Math.round((processed / total) * 100)),
      phase,
    });

  emit(0, "preparando");

  const parts: string[] = [];
  if (format === "csv") parts.push(columns.map((c) => csvEscape(c.label)).join(","));

  const jsonRows: Record<string, unknown>[] = [];
  let processed = 0;

  for (let i = 0; i < total; i += chunkSize) {
    if (signal?.aborted) {
      emit(processed, "cancelado");
      return {
        content: "",
        mime: format === "csv" ? "text/csv;charset=utf-8" : "application/json",
        filename: opsExportFilename(name, format),
        rows: processed,
        durationMs: now() - startedAt,
        canceled: true,
      };
    }

    const slice = rows.slice(i, i + chunkSize);
    for (const row of slice) {
      if (format === "csv") {
        parts.push(columns.map((c) => csvEscape(c.value(row))).join(","));
      } else {
        const obj: Record<string, unknown> = {};
        for (const c of columns) obj[c.key] = c.value(row);
        jsonRows.push(obj);
      }
    }
    processed += slice.length;
    emit(processed, "gerando");
    await yieldFn();
  }

  emit(processed, "finalizando");

  const content =
    format === "csv"
      ? parts.join("\n")
      : JSON.stringify({ generatedAt: new Date(now()).toISOString(), count: jsonRows.length, rows: jsonRows }, null, 2);

  emit(processed, "concluido");

  return {
    content,
    mime: format === "csv" ? "text/csv;charset=utf-8" : "application/json",
    filename: opsExportFilename(name, format),
    rows: processed,
    durationMs: now() - startedAt,
    canceled: false,
  };
}
