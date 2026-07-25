/**
 * Download assíncrono com progresso para CSV/XLSX.
 * - Reporta progresso (bytes emitidos ou linhas geradas) via callback.
 * - Suporta cancelamento via AbortSignal.
 * - Erros amigáveis para o usuário.
 */
import { toCsvStream, downloadCsvStream, type CsvColumn } from "@/lib/csv";

export type DownloadProgress = {
  phase: "preparing" | "streaming" | "packaging" | "done" | "error" | "canceled";
  processed: number;
  total?: number;
  message?: string;
};

export type DownloadOptions<T> = {
  filename: string;
  columns: CsvColumn<T>[];
  rows: T[] | AsyncIterable<T>;
  format: "csv" | "xlsx";
  signal?: AbortSignal;
  onProgress?: (p: DownloadProgress) => void;
};

function friendlyError(e: unknown): string {
  const msg = (e as Error)?.message ?? String(e);
  if (/abort/i.test(msg)) return "Download cancelado.";
  if (/network|fetch/i.test(msg)) return "Falha de rede — verifique sua conexão e tente novamente.";
  if (/quota|storage/i.test(msg)) return "Armazenamento local cheio — libere espaço e tente novamente.";
  if (/permission/i.test(msg)) return "Sem permissão para salvar o arquivo.";
  return `Falha ao gerar o arquivo: ${msg}`;
}

async function* countingIterable<T>(
  rows: T[] | AsyncIterable<T>,
  signal: AbortSignal | undefined,
  onCount: (n: number) => void,
): AsyncGenerator<T> {
  let n = 0;
  const iter: AsyncIterator<T> | Iterator<T> =
    Symbol.asyncIterator in Object(rows)
      ? (rows as AsyncIterable<T>)[Symbol.asyncIterator]()
      : (rows as T[])[Symbol.iterator]();
  while (true) {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    const nx = await (iter as AsyncIterator<T>).next();
    if (nx.done) break;
    n++;
    if (n % 100 === 0) onCount(n);
    yield nx.value;
  }
  onCount(n);
}

function rowsToXlsxXml<T>(rows: T[], columns: CsvColumn<T>[]): string {
  // SpreadsheetML 2003 — abre no Excel/LibreOffice e mantém tipos básicos.
  const esc = (s: string) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]!));
  const header = columns
    .map((c) => `<Cell><Data ss:Type="String">${esc(c.header)}</Data></Cell>`)
    .join("");
  const body = rows
    .map((r) => {
      const cells = columns
        .map((c) => {
          const v = c.value(r);
          if (v === null || v === undefined) return `<Cell><Data ss:Type="String"></Data></Cell>`;
          const type = typeof v === "number" && Number.isFinite(v) ? "Number" : "String";
          return `<Cell><Data ss:Type="${type}">${esc(String(v))}</Data></Cell>`;
        })
        .join("");
      return `<Row>${cells}</Row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Worksheet ss:Name="Export"><Table><Row>${header}</Row>${body}</Table></Worksheet>
</Workbook>`;
}

function triggerBlobDownload(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function asyncDownload<T>(opts: DownloadOptions<T>): Promise<void> {
  const { filename, columns, rows, format, signal, onProgress } = opts;
  const emit = (p: DownloadProgress) => onProgress?.(p);
  try {
    emit({ phase: "preparing", processed: 0, message: "Preparando dados…" });

    if (signal?.aborted) throw new DOMException("aborted", "AbortError");

    if (format === "csv") {
      let processed = 0;
      const wrapped = countingIterable(rows, signal, (n) => {
        processed = n;
        emit({ phase: "streaming", processed, message: `${n} linhas processadas…` });
      });
      const stream = toCsvStream(wrapped, columns, { chunkSize: 500 });
      emit({ phase: "packaging", processed, message: "Finalizando arquivo…" });
      await downloadCsvStream(filename, stream);
      emit({ phase: "done", processed, message: "Arquivo pronto." });
      return;
    }

    // XLSX (SpreadsheetML): coletar em memória (ok para <=100k linhas).
    const collected: T[] = [];
    for await (const r of countingIterable(rows, signal, (n) => {
      emit({ phase: "streaming", processed: n, message: `${n} linhas processadas…` });
    })) {
      collected.push(r);
    }
    emit({ phase: "packaging", processed: collected.length, message: "Gerando XLSX…" });
    const xml = rowsToXlsxXml(collected, columns);
    const blob = new Blob(["\ufeff" + xml], {
      type: "application/vnd.ms-excel;charset=utf-8;",
    });
    triggerBlobDownload(filename, blob);
    emit({ phase: "done", processed: collected.length, message: "Arquivo pronto." });
  } catch (e) {
    const aborted = signal?.aborted || (e as Error)?.name === "AbortError";
    emit({
      phase: aborted ? "canceled" : "error",
      processed: 0,
      message: aborted ? "Download cancelado." : friendlyError(e),
    });
    if (!aborted) throw e;
  }
}
