/**
 * MÓDULO INDEPENDENTE — Histórico de execuções do scan e diff before/after
 * por internal_id, com busca e ordenação. Puro: sem I/O.
 */

export type ScanRunRow = {
  id: string;
  correlation_id: string;
  source: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  total_findings: number;
  remaining_findings: number;
  accepted_findings: number;
  snapshot: unknown;
  notes?: string | null;
};

export type SnapshotFinding = {
  internal_id: string;
  scanner_name: string;
  finding_name: string;
  severity: string;
  status: string;
  accepted: boolean;
};

export type DiffChange =
  | "added"
  | "removed"
  | "severity_changed"
  | "accepted"
  | "unaccepted"
  | "unchanged";

export type DiffRow = {
  internal_id: string;
  change: DiffChange;
  before_severity: string | null;
  after_severity: string | null;
  before_status: string | null;
  after_status: string | null;
  finding_name: string;
};

const SEV_ORDER: Record<string, number> = { critical: 0, error: 1, warn: 2, info: 3 };

export function normalizeSnapshot(raw: unknown): SnapshotFinding[] {
  if (!Array.isArray(raw)) return [];
  const out: SnapshotFinding[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const id = typeof o.internal_id === "string" ? o.internal_id : "";
    if (!id) continue;
    out.push({
      internal_id: id,
      scanner_name: typeof o.scanner_name === "string" ? o.scanner_name : "agent_security",
      finding_name: typeof o.finding_name === "string" ? o.finding_name : id,
      severity: typeof o.severity === "string" ? o.severity : "info",
      status: typeof o.status === "string" ? o.status : "open",
      accepted: o.accepted === true,
    });
  }
  return out;
}

/** Compara dois snapshots e devolve uma linha por internal_id afetado. */
export function diffRuns(beforeRaw: unknown, afterRaw: unknown): DiffRow[] {
  const before = new Map(normalizeSnapshot(beforeRaw).map((f) => [f.internal_id, f]));
  const after = new Map(normalizeSnapshot(afterRaw).map((f) => [f.internal_id, f]));
  const ids = new Set([...before.keys(), ...after.keys()]);
  const rows: DiffRow[] = [];

  for (const id of ids) {
    const b = before.get(id) ?? null;
    const a = after.get(id) ?? null;
    let change: DiffChange = "unchanged";
    if (!b && a) change = "added";
    else if (b && !a) change = "removed";
    else if (b && a) {
      if (b.severity !== a.severity) change = "severity_changed";
      else if (!b.accepted && a.accepted) change = "accepted";
      else if (b.accepted && !a.accepted) change = "unaccepted";
    }
    rows.push({
      internal_id: id,
      change,
      before_severity: b?.severity ?? null,
      after_severity: a?.severity ?? null,
      before_status: b?.status ?? null,
      after_status: a?.status ?? null,
      finding_name: a?.finding_name ?? b?.finding_name ?? id,
    });
  }
  return rows;
}

export type DiffSort = "internal_id" | "change" | "severity";

export function searchAndSortDiff(
  rows: DiffRow[],
  opts: { query?: string; change?: DiffChange | "all"; sort?: DiffSort; dir?: "asc" | "desc" } = {},
): DiffRow[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  const change = opts.change ?? "all";
  let out = rows.filter((r) => {
    if (change !== "all" && r.change !== change) return false;
    if (!q) return true;
    return (
      r.internal_id.toLowerCase().includes(q) ||
      r.finding_name.toLowerCase().includes(q) ||
      (r.after_severity ?? "").toLowerCase().includes(q) ||
      (r.before_severity ?? "").toLowerCase().includes(q)
    );
  });

  const sort = opts.sort ?? "change";
  const dir = opts.dir === "desc" ? -1 : 1;
  out = [...out].sort((a, b) => {
    if (sort === "internal_id") return a.internal_id.localeCompare(b.internal_id) * dir;
    if (sort === "severity") {
      const sa = SEV_ORDER[a.after_severity ?? a.before_severity ?? "info"] ?? 9;
      const sb = SEV_ORDER[b.after_severity ?? b.before_severity ?? "info"] ?? 9;
      return (sa - sb || a.internal_id.localeCompare(b.internal_id)) * dir;
    }
    return (a.change.localeCompare(b.change) || a.internal_id.localeCompare(b.internal_id)) * dir;
  });
  return out;
}

export function diffCounts(rows: DiffRow[]): Record<DiffChange, number> {
  const base: Record<DiffChange, number> = {
    added: 0,
    removed: 0,
    severity_changed: 0,
    accepted: 0,
    unaccepted: 0,
    unchanged: 0,
  };
  for (const r of rows) base[r.change] += 1;
  return base;
}

function cell(v: string): string {
  return /[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function buildDiffCsv(rows: DiffRow[]): string {
  const header = [
    "internal_id",
    "mudanca",
    "severidade_antes",
    "severidade_depois",
    "status_antes",
    "status_depois",
    "achado",
  ].join(",");
  const body = rows.map((r) =>
    [
      r.internal_id,
      r.change,
      r.before_severity ?? "",
      r.after_severity ?? "",
      r.before_status ?? "",
      r.after_status ?? "",
      r.finding_name,
    ]
      .map((v) => cell(String(v)))
      .join(","),
  );
  return [header, ...body].join("\n");
}

/** Filtra execuções por busca livre e origem. */
export function filterRuns(
  runs: ScanRunRow[],
  opts: { query?: string; source?: string } = {},
): ScanRunRow[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  return runs.filter((r) => {
    if (opts.source && opts.source !== "all" && r.source !== opts.source) return false;
    if (!q) return true;
    return (
      r.correlation_id.toLowerCase().includes(q) ||
      r.source.toLowerCase().includes(q) ||
      (r.notes ?? "").toLowerCase().includes(q)
    );
  });
}

/** Escolhe a execução anterior imediata para comparação. */
export function pickPreviousRun(runs: ScanRunRow[], currentId: string): ScanRunRow | null {
  const ordered = [...runs].sort((a, b) => b.started_at.localeCompare(a.started_at));
  const idx = ordered.findIndex((r) => r.id === currentId);
  if (idx < 0 || idx + 1 >= ordered.length) return null;
  return ordered[idx + 1];
}
