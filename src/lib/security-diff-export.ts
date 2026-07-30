/**
 * MÓDULO INDEPENDENTE — Exportação CSV/JSON do relatório antes/depois (diff)
 * dos achados de segurança (/admin/security-exceptions).
 *
 * Lógica pura: recebe as entradas do relatório e devolve texto pronto para
 * download, incluindo os internal_ids corrigidos e as mudanças de
 * severidade/motivo (status).
 */

export type DiffState = { status: string; severity: string } | null;

export type DiffEntryLike = {
  internal_id: string;
  scanner_name: string;
  before: DiffState;
  after: DiffState;
  change: string;
};

export type DiffExportRow = {
  internal_id: string;
  scanner_name: string;
  status_antes: string;
  status_depois: string;
  severidade_antes: string;
  severidade_depois: string;
  mudanca: string;
  status_mudou: string;
  severidade_mudou: string;
};

const dash = (v: string | undefined | null) => (v && v.trim() ? v : "—");

export function toDiffExportRows(entries: DiffEntryLike[] | null | undefined): DiffExportRow[] {
  return (entries ?? []).map((e) => {
    const sb = dash(e.before?.status);
    const sa = dash(e.after?.status);
    const vb = dash(e.before?.severity);
    const va = dash(e.after?.severity);
    return {
      internal_id: e.internal_id,
      scanner_name: e.scanner_name,
      status_antes: sb,
      status_depois: sa,
      severidade_antes: vb,
      severidade_depois: va,
      mudanca: e.change,
      status_mudou: sb === sa ? "no" : "sim",
      severidade_mudou: vb === va ? "no" : "sim",
    };
  });
}

/** Apenas os internal_ids que passaram para "fixed". */
export function fixedInternalIds(entries: DiffEntryLike[] | null | undefined): string[] {
  return (entries ?? []).filter((e) => e.change === "fixed").map((e) => e.internal_id);
}

/** Entradas em que a severidade mudou (subiu ou desceu). */
export function severityChanges(entries: DiffEntryLike[] | null | undefined): Array<{
  internal_id: string;
  from: string;
  to: string;
}> {
  return (entries ?? [])
    .filter((e) => dash(e.before?.severity) !== dash(e.after?.severity))
    .map((e) => ({
      internal_id: e.internal_id,
      from: dash(e.before?.severity),
      to: dash(e.after?.severity),
    }));
}

const CSV_HEADERS: Array<keyof DiffExportRow> = [
  "internal_id",
  "scanner_name",
  "status_antes",
  "status_depois",
  "severidade_antes",
  "severidade_depois",
  "mudanca",
  "status_mudou",
  "severidade_mudou",
];

function csvCell(value: string): string {
  let s = value ?? "";
  // Neutraliza injeção de fórmula em Excel/Sheets (CWE-1236).
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildDiffCsv(entries: DiffEntryLike[] | null | undefined): string {
  const rows = toDiffExportRows(entries);
  const head = CSV_HEADERS.join(",");
  const body = rows.map((r) => CSV_HEADERS.map((h) => csvCell(String(r[h]))).join(",")).join("\n");
  return `${head}\n${body}${body ? "\n" : ""}`;
}

export type DiffJsonPayload = {
  generated_at: string;
  correlation_id: string | null;
  allowlist: string[];
  missing: string[];
  summary: Record<string, number>;
  fixed_internal_ids: string[];
  severity_changes: Array<{ internal_id: string; from: string; to: string }>;
  entries: DiffExportRow[];
};

export function buildDiffJson(
  input: {
    entries: DiffEntryLike[] | null | undefined;
    allowlist?: string[];
    missing?: string[];
    summary?: Record<string, number>;
    correlationId?: string | null;
  },
  now: Date = new Date(),
): DiffJsonPayload {
  return {
    generated_at: now.toISOString(),
    correlation_id: input.correlationId ?? null,
    allowlist: input.allowlist ?? [],
    missing: input.missing ?? [],
    summary: input.summary ?? {},
    fixed_internal_ids: fixedInternalIds(input.entries),
    severity_changes: severityChanges(input.entries),
    entries: toDiffExportRows(input.entries),
  };
}

export function diffFilename(ext: "csv" | "json", now: Date = new Date()): string {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `security-diff-${stamp}.${ext}`;
}

/** Dispara o download no browser (no-op fora do browser). */
export function downloadDiffFile(filename: string, content: string, mime: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
