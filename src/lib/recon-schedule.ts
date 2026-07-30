/**
 * MÓDULO INDEPENDENTE — Reconciliação diária agendada.
 *
 * Lógica pura: resumo das execuções, classificação do estado da última
 * execução e sugestão de ações rápidas (dias/origens a recalcular).
 */
import type { ReconRow } from "@/lib/campaign-reconciliation";
import { evaluateRecon } from "@/lib/campaign-reconciliation";

export type ReconRunRow = {
  id: string;
  source: string;
  status: string;
  days: number;
  rows_total: number;
  ok_count: number;
  warn_count: number;
  critical_count: number;
  worst_drift_pct: number;
  summary: { divergent?: DivergentEntry[] } | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  created_at: string;
};

export type DivergentEntry = {
  day: string;
  source: string;
  events_diff: number;
  sessions_diff: number;
  driftPct: number;
  severity: "warn" | "critical";
};

/** Extrai os dias/origens divergentes de um conjunto de linhas cruas. */
export function divergentEntries(rows: ReconRow[], limit = 50): DivergentEntry[] {
  return evaluateRecon(rows)
    .filter((r) => r.severity !== "ok")
    .sort((a, b) => b.driftPct - a.driftPct)
    .slice(0, limit)
    .map((r) => ({
      day: r.day,
      source: r.source,
      events_diff: r.events_diff,
      sessions_diff: r.sessions_diff,
      driftPct: r.driftPct,
      severity: r.severity as "warn" | "critical",
    }));
}

export type ReconRunStats = {
  rows_total: number;
  ok_count: number;
  warn_count: number;
  critical_count: number;
  worst_drift_pct: number;
  divergent: DivergentEntry[];
};

export function buildReconRunStats(rows: ReconRow[]): ReconRunStats {
  const evaluated = evaluateRecon(rows);
  const divergent = divergentEntries(rows);
  return {
    rows_total: evaluated.length,
    ok_count: evaluated.filter((r) => r.severity === "ok").length,
    warn_count: evaluated.filter((r) => r.severity === "warn").length,
    critical_count: evaluated.filter((r) => r.severity === "critical").length,
    worst_drift_pct: evaluated.reduce((m, r) => Math.max(m, r.driftPct), 0),
    divergent,
  };
}

export type ReconRunHealth = "ok" | "drift" | "critical" | "error" | "unknown";

export function reconRunHealth(run: ReconRunRow | null): ReconRunHealth {
  if (!run) return "unknown";
  if (run.status === "error") return "error";
  if (run.critical_count > 0) return "critical";
  if (run.warn_count > 0) return "drift";
  return "ok";
}

export function reconRunHealthLabel(h: ReconRunHealth): string {
  switch (h) {
    case "ok":
      return "Sem divergências";
    case "drift":
      return "Divergências leves";
    case "critical":
      return "Divergências críticas";
    case "error":
      return "Falha na reconciliação";
    default:
      return "Sem dados";
  }
}

/**
 * Ação rápida: quantos dias precisam ser recalculados para cobrir o dia
 * divergente mais antigo (mínimo 1, máximo 180).
 */
export function daysToRecompute(entries: DivergentEntry[], now: Date = new Date()): number {
  if (entries.length === 0) return 0;
  const oldest = entries.reduce((min, e) => (e.day < min ? e.day : min), entries[0].day);
  const diffDays = Math.ceil((now.getTime() - Date.parse(`${oldest}T00:00:00Z`)) / 86_400_000) + 1;
  return Math.max(1, Math.min(180, diffDays));
}
