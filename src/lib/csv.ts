/**
 * Exportação CSV client-side.
 *
 * `toCsv(rows, columns)` gera string CSV (com escape RFC 4180).
 * `downloadCsv(filename, csv)` dispara o download no browser.
 * Usado nas telas de Resumo, Vendas e Campanhas.
 */
export type CsvColumn<T> = {
  key: string;
  header: string;
  value: (row: T) => string | number | null | undefined;
};

function escape(cell: string | number | null | undefined): string {
  if (cell === null || cell === undefined) return "";
  const s = String(cell);
  if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const head = columns.map((c) => escape(c.header)).join(",");
  const body = rows
    .map((r) => columns.map((c) => escape(c.value(r))).join(","))
    .join("\n");
  return `${head}\n${body}\n`;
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
