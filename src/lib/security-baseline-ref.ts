/**
 * MÓDULO INDEPENDENTE — Controle de linha de base por execução do scan.
 * Permite escolher qual execução anterior serve de referência e recalcular
 * quais findings são "novos". Puro: sem I/O.
 */
import { normalizeSnapshot, type ScanRunRow, type SnapshotFinding } from "./security-scan-history";

export type BaselineMode = "latest" | "run" | "manual_list";

export type BaselineRef = {
  mode: BaselineMode;
  run_id?: string | null;
  correlation_id?: string | null;
  note?: string | null;
};

export const DEFAULT_BASELINE: BaselineRef = { mode: "latest", run_id: null, correlation_id: null };

/**
 * Resolve qual execução serve de linha de base.
 * - `run`: a execução escolhida explicitamente (por id ou correlation id).
 * - `latest`: a execução concluída imediatamente anterior à atual.
 */
export function resolveBaselineRun(
  runs: ScanRunRow[],
  ref: BaselineRef,
  currentRunId?: string | null,
): ScanRunRow | null {
  const sorted = [...runs].sort((a, b) => b.started_at.localeCompare(a.started_at));
  if (ref.mode === "run") {
    const found = sorted.find(
      (r) => (ref.run_id && r.id === ref.run_id) || (ref.correlation_id && r.correlation_id === ref.correlation_id),
    );
    return found ?? null;
  }
  if (ref.mode === "manual_list") return null;
  const withoutCurrent = currentRunId ? sorted.filter((r) => r.id !== currentRunId) : sorted;
  return withoutCurrent[0] ?? null;
}

export type NewFinding = {
  internal_id: string;
  severity: string;
  finding_name: string;
  reason: "not_in_baseline" | "severity_increased" | "reopened";
};

const SEV_RANK: Record<string, number> = { critical: 4, error: 3, warn: 2, info: 1 };
const rank = (s?: string | null) => SEV_RANK[(s ?? "info").toLowerCase()] ?? 1;

/**
 * Recalcula quais achados abertos são novos em relação à linha de base.
 * Achados aceitos nunca contam como novos.
 */
export function recomputeNewFindings(input: {
  current: unknown | SnapshotFinding[];
  baseline: unknown | SnapshotFinding[] | null;
  manualIds?: string[];
}): NewFinding[] {
  const current = Array.isArray(input.current) && isSnapshotArray(input.current)
    ? (input.current as SnapshotFinding[])
    : normalizeSnapshot(input.current);

  const baselineList = input.baseline
    ? isSnapshotArray(input.baseline)
      ? (input.baseline as SnapshotFinding[])
      : normalizeSnapshot(input.baseline)
    : [];

  const manual = new Set((input.manualIds ?? []).map((s) => s.trim()).filter(Boolean));
  const base = new Map(baselineList.map((f) => [f.internal_id, f]));

  const out: NewFinding[] = [];
  for (const f of current) {
    if (f.accepted) continue;
    if (f.status !== "open") continue;
    if (manual.has(f.internal_id)) continue;
    const b = base.get(f.internal_id);
    if (!b) {
      out.push({ ...pick(f), reason: "not_in_baseline" });
      continue;
    }
    if (rank(f.severity) > rank(b.severity)) {
      out.push({ ...pick(f), reason: "severity_increased" });
      continue;
    }
    if (b.status !== "open" || b.accepted) {
      out.push({ ...pick(f), reason: "reopened" });
    }
  }

  return out.sort((a, b) => rank(b.severity) - rank(a.severity) || a.internal_id.localeCompare(b.internal_id));
}

function pick(f: SnapshotFinding) {
  return { internal_id: f.internal_id, severity: f.severity, finding_name: f.finding_name };
}

function isSnapshotArray(v: unknown): boolean {
  return (
    Array.isArray(v) &&
    (v.length === 0 ||
      (typeof v[0] === "object" && v[0] !== null && "internal_id" in (v[0] as object) && "accepted" in (v[0] as object)))
  );
}

export function describeBaseline(ref: BaselineRef, run: ScanRunRow | null): string {
  if (ref.mode === "manual_list") return "Linha de base manual (lista de internal_ids)";
  if (!run) return "Nenhuma execução anterior disponível como referência";
  const when = new Date(run.started_at).toLocaleString("pt-BR");
  return `Referência: ${run.correlation_id} · ${when} · ${run.remaining_findings} restante(s)`;
}

export function validateBaselineRef(ref: BaselineRef): string[] {
  const errors: string[] = [];
  if (!["latest", "run", "manual_list"].includes(ref.mode)) errors.push("modo inválido");
  if (ref.mode === "run" && !ref.run_id && !ref.correlation_id) {
    errors.push("escolha a execução de referência");
  }
  if ((ref.note ?? "").length > 400) errors.push("nota muito longa (máximo 400 caracteres)");
  return errors;
}
