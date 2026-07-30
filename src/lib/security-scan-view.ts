/**
 * MÓDULO INDEPENDENTE — Visão consolidada do último security scan.
 *
 * Lógica pura: recebe as linhas cruas de `security_findings_log` (mais as
 * exceções aceitas) e devolve o estado atual por internal_id, além das
 * exportações CSV/JSON filtradas por internal_ids.
 */

export type ScanLogRow = {
  scanner_name: string;
  internal_id: string;
  finding_name?: string | null;
  severity?: string | null;
  status?: string | null;
  rationale?: string | null;
  handled_at?: string | null;
};

export type AcceptedRef = {
  scanner_name: string;
  internal_id: string;
  rationale?: string | null;
  decided_by?: string | null;
  decided_at?: string | null;
};

export type ScanFindingView = {
  scanner_name: string;
  internal_id: string;
  finding_name: string;
  severity: string;
  status: string;
  rationale: string;
  handled_at: string;
  accepted: boolean;
  accepted_rationale: string;
  accepted_by: string;
  accepted_at: string;
};

const SEV_ORDER: Record<string, number> = { critical: 0, error: 1, warn: 2, info: 3 };

const txt = (v: unknown): string =>
  typeof v === "string" && v.trim() ? v.trim() : "";

/** Normaliza uma lista de internal_ids vinda de textarea/URL. */
export function parseInternalIds(raw: string | null | undefined): string[] {
  return (raw ?? "")
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i);
}

/**
 * Mantém apenas o registro mais recente por (scanner_name, internal_id) e
 * marca os que possuem exceção ativa ("intencional/aceito").
 */
export function buildScanView(
  rows: ScanLogRow[] | null | undefined,
  accepted: AcceptedRef[] | null | undefined = [],
): ScanFindingView[] {
  const acc = new Map<string, AcceptedRef>();
  for (const a of accepted ?? []) acc.set(`${a.scanner_name}:${a.internal_id}`, a);

  const latest = new Map<string, ScanLogRow>();
  for (const r of rows ?? []) {
    if (!r || !r.internal_id) continue;
    const key = `${r.scanner_name}:${r.internal_id}`;
    const prev = latest.get(key);
    if (!prev || (txt(r.handled_at) > txt(prev.handled_at))) latest.set(key, r);
  }

  return [...latest.entries()]
    .map(([key, r]) => {
      const a = acc.get(key);
      return {
        scanner_name: r.scanner_name,
        internal_id: r.internal_id,
        finding_name: txt(r.finding_name) || r.internal_id,
        severity: txt(r.severity) || "warn",
        status: txt(r.status) || "open",
        rationale: txt(r.rationale),
        handled_at: txt(r.handled_at),
        accepted: Boolean(a),
        accepted_rationale: txt(a?.rationale),
        accepted_by: txt(a?.decided_by),
        accepted_at: txt(a?.decided_at),
      } satisfies ScanFindingView;
    })
    .sort((a, b) => {
      const sa = SEV_ORDER[a.severity] ?? 9;
      const sb = SEV_ORDER[b.severity] ?? 9;
      if (sa !== sb) return sa - sb;
      return a.internal_id.localeCompare(b.internal_id);
    });
}

/** Somente os achados que ainda exigem ação (abertos e não aceitos). */
export function remainingFindings(views: ScanFindingView[]): ScanFindingView[] {
  return views.filter((v) => v.status === "open" && !v.accepted);
}

/** Filtra a visão por internal_ids (lista vazia = sem filtro). */
export function filterByInternalIds(
  views: ScanFindingView[],
  ids: string[] | null | undefined,
): ScanFindingView[] {
  const set = new Set((ids ?? []).map((i) => i.trim()).filter(Boolean));
  if (!set.size) return views;
  return views.filter((v) => set.has(v.internal_id));
}

/** Contagem por severidade dos achados informados. */
export function severityCounts(views: ScanFindingView[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of views) out[v.severity] = (out[v.severity] ?? 0) + 1;
  return out;
}

const CSV_HEADERS = [
  "internal_id",
  "scanner_name",
  "finding_name",
  "severity",
  "status",
  "accepted",
  "accepted_at",
  "handled_at",
] as const;

export function csvCell(value: string): string {
  let s = value ?? "";
  // Neutraliza injeção de fórmula em Excel/Sheets (CWE-1236).
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildScanCsv(views: ScanFindingView[]): string {
  const head = CSV_HEADERS.join(",");
  const body = views
    .map((v) =>
      CSV_HEADERS.map((h) =>
        csvCell(String(h === "accepted" ? (v.accepted ? "sim" : "nao") : (v[h] ?? ""))),
      ).join(","),
    )
    .join("\n");
  return `${head}\n${body}${body ? "\n" : ""}`;
}

export type ScanJsonPayload = {
  generated_at: string;
  correlation_id: string | null;
  internal_ids_filter: string[];
  total: number;
  remaining: number;
  severity_counts: Record<string, number>;
  findings: ScanFindingView[];
};

export function buildScanJson(input: {
  views: ScanFindingView[];
  correlationId?: string | null;
  filter?: string[];
  generatedAt?: string;
}): ScanJsonPayload {
  const views = input.views ?? [];
  return {
    generated_at: input.generatedAt ?? new Date().toISOString(),
    correlation_id: input.correlationId ?? null,
    internal_ids_filter: input.filter ?? [],
    total: views.length,
    remaining: remainingFindings(views).length,
    severity_counts: severityCounts(views),
    findings: views,
  };
}

export function scanFilename(ext: "csv" | "json", now = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `security-scan-${stamp}.${ext}`;
}

export function downloadTextFile(name: string, content: string, mime: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
