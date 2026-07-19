/**
 * Exportação CSV client-side.
 *
 * - `toCsv(rows, columns)` — string CSV completa (útil para conjuntos pequenos).
 * - `toCsvStream(rows, columns, { chunkSize })` — ReadableStream<Uint8Array>
 *   com escape RFC 4180. Emite a linha de header + linhas em blocos, cede o
 *   event loop entre blocos e não mantém a saída inteira em memória.
 * - `downloadCsvStream(filename, stream)` — coleta o stream num Blob e dispara
 *   o download. Coletar é inevitável no browser (não há File System Access
 *   universal), mas os chunks continuam menores que a string monolítica.
 */
export type CsvColumn<T> = {
  key: string;
  header: string;
  value: (row: T) => string | number | null | undefined;
};

function escape(cell: string | number | null | undefined): string {
  if (cell === null || cell === undefined) return "";
  let s = String(cell);
  // CSV formula injection (CWE-1236): células iniciadas com =, +, -, @,
  // TAB ou CR são interpretadas como fórmula por Excel/Sheets/Numbers.
  // Prefixamos com aspa simples para neutralizar sem perder o conteúdo.
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function renderRow<T>(row: T, columns: CsvColumn<T>[]): string {
  return columns.map((c) => escape(c.value(row))).join(",");
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const head = columns.map((c) => escape(c.header)).join(",");
  const body = rows.map((r) => renderRow(r, columns)).join("\n");
  return `${head}\n${body}\n`;
}

export type StreamOpts = {
  /** Linhas por chunk (default 500). */
  chunkSize?: number;
  /** BOM UTF-8 para Excel — default true. */
  bom?: boolean;
};

export function toCsvStream<T>(
  rows: Iterable<T> | AsyncIterable<T>,
  columns: CsvColumn<T>[],
  opts: StreamOpts = {},
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const chunkSize = Math.max(1, opts.chunkSize ?? 500);
  const withBom = opts.bom !== false;
  const header = columns.map((c) => escape(c.header)).join(",") + "\n";

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      if (withBom) controller.enqueue(encoder.encode("\ufeff"));
      controller.enqueue(encoder.encode(header));

      const buffer: string[] = [];
      const flush = () => {
        if (buffer.length === 0) return;
        controller.enqueue(encoder.encode(buffer.join("\n") + "\n"));
        buffer.length = 0;
      };

      const iterator: AsyncIterator<T> | Iterator<T> =
        Symbol.asyncIterator in Object(rows)
          ? (rows as AsyncIterable<T>)[Symbol.asyncIterator]()
          : (rows as Iterable<T>)[Symbol.iterator]();

      try {
        while (true) {
          const next = await iterator.next();
          if (next.done) break;
          buffer.push(renderRow(next.value, columns));
          if (buffer.length >= chunkSize) {
            flush();
            // Devolve o event loop para não bloquear a UI em datasets grandes.
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        flush();
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

export async function downloadCsvStream(
  filename: string,
  stream: ReadableStream<Uint8Array>,
) {
  if (typeof window === "undefined") return;
  const response = new Response(stream, {
    headers: { "content-type": "text/csv;charset=utf-8;" },
  });
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCsv(filename: string, csv: string) {
  if (typeof window === "undefined") return;
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
