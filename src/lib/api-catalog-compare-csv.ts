/**
 * CSV estendido do histórico do catálogo de APIs.
 * Inclui notes/tags, deltas por status entre execução N e N-1 e uma seção
 * final com totais agregados por rota (changed/recovered/timeout/error).
 */
export type HistoryLite = {
  ranAt: number;
  source?: "local" | "cloud";
  status: number;
  ok: boolean;
  durationMs: number;
  attempts: number;
  viewport: string;
  timedOut?: boolean;
  changed?: boolean;
  recovered?: boolean;
  previousStatus?: number | null;
  expected?: string | null;
  notes?: string;
  tags?: string[];
  body?: string;
};

export type RouteRef = { method: string; path: string; category?: string; auth?: string };

function esc(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildExtendedHistoryCsv(entry: RouteRef, items: HistoryLite[]): string {
  const cols = [
    "route_method", "route_path", "category", "auth",
    "ranAt", "source", "status", "ok", "durationMs", "attempts", "viewport",
    "timedOut", "changed", "recovered", "previousStatus", "delta_status",
    "expected", "notes", "tags",
  ];
  const lines: string[] = [];
  lines.push(cols.map(esc).join(","));
  const sorted = [...items].sort((x, y) => y.ranAt - x.ranAt);
  sorted.forEach((h, i) => {
    const prev = sorted[i + 1];
    const dStatus = prev ? `${prev.status}->${h.status}` : "";
    lines.push([
      entry.method, entry.path, entry.category ?? "", entry.auth ?? "",
      new Date(h.ranAt).toISOString(),
      h.source ?? "local", h.status, h.ok, h.durationMs, h.attempts, h.viewport,
      !!h.timedOut, !!h.changed, !!h.recovered, h.previousStatus ?? "",
      dStatus, h.expected ?? "", h.notes ?? "", (h.tags ?? []).join("|"),
    ].map(esc).join(","));
  });

  // Totais por rota (única rota nesse CSV; ainda assim registramos)
  const t = { total: items.length, changed: 0, recovered: 0, timeout: 0, error: 0 };
  for (const h of items) {
    if (h.changed) t.changed++;
    if (h.recovered) t.recovered++;
    if (h.timedOut) t.timeout++;
    if (!h.ok) t.error++;
  }
  lines.push("");
  lines.push("# Totais por rota");
  lines.push(["route", "total", "changed", "recovered", "timeout", "error"].map(esc).join(","));
  lines.push([`${entry.method} ${entry.path}`, t.total, t.changed, t.recovered, t.timeout, t.error].map(esc).join(","));

  return "\ufeff" + lines.join("\n") + "\n";
}
