/**
 * MÓDULO INDEPENDENTE — Resumo visual do relatório antes/depois (diff) dos
 * achados de segurança: agrupamento por tipo de mudança e por severidade.
 *
 * Lógica pura, sem React/banco.
 */
import type { DiffEntryLike } from "@/lib/security-diff-export";

export const CHANGE_ORDER = ["fixed", "ignored", "regressed", "new", "gone", "unchanged"] as const;
export type ChangeKind = (typeof CHANGE_ORDER)[number];

export const CHANGE_LABELS: Record<string, string> = {
  fixed: "Corrigido",
  ignored: "Ignorado",
  regressed: "Regrediu",
  new: "Novo",
  gone: "Sumiu",
  unchanged: "Sem mudança",
};

export const SEVERITY_ORDER = ["critical", "error", "high", "warn", "medium", "low", "info"] as const;

export type Bucket = {
  key: string;
  label: string;
  count: number;
  pct: number;
  ids: string[];
};

const norm = (v: string | null | undefined) => (v && v.trim() ? v.trim().toLowerCase() : "—");

function toBuckets(
  pairs: Array<{ key: string; id: string }>,
  order: readonly string[],
  labels?: Record<string, string>,
): Bucket[] {
  const map = new Map<string, string[]>();
  for (const p of pairs) map.set(p.key, [...(map.get(p.key) ?? []), p.id]);
  const total = pairs.length || 1;
  return [...map.entries()]
    .map(([key, ids]) => ({
      key,
      label: labels?.[key] ?? key,
      count: ids.length,
      pct: Math.round((ids.length / total) * 100),
      ids,
    }))
    .sort((a, b) => {
      const ai = order.indexOf(a.key);
      const bi = order.indexOf(b.key);
      if (ai !== bi) return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
      return b.count - a.count;
    });
}

export type DiffVisualSummary = {
  total: number;
  byChange: Bucket[];
  bySeverityAfter: Bucket[];
  severityMoves: Array<{ internal_id: string; from: string; to: string; direction: "up" | "down" | "same" }>;
  fixedIds: string[];
  regressedIds: string[];
  impactScore: number;
};

function severityRank(sev: string): number {
  const i = SEVERITY_ORDER.indexOf(sev as (typeof SEVERITY_ORDER)[number]);
  return i < 0 ? SEVERITY_ORDER.length : i;
}

export function buildDiffVisualSummary(
  entries: DiffEntryLike[] | null | undefined,
): DiffVisualSummary {
  const list = entries ?? [];
  const byChange = toBuckets(
    list.map((e) => ({ key: e.change, id: e.internal_id })),
    CHANGE_ORDER,
    CHANGE_LABELS,
  );
  const bySeverityAfter = toBuckets(
    list.map((e) => ({ key: norm(e.after?.severity ?? e.before?.severity), id: e.internal_id })),
    SEVERITY_ORDER,
  );

  const severityMoves = list
    .map((e) => {
      const from = norm(e.before?.severity);
      const to = norm(e.after?.severity);
      const direction: "up" | "down" | "same" =
        from === to ? "same" : severityRank(to) < severityRank(from) ? "up" : "down";
      return { internal_id: e.internal_id, from, to, direction };
    })
    .filter((m) => m.direction !== "same");

  const fixedIds = list.filter((e) => e.change === "fixed").map((e) => e.internal_id);
  const regressedIds = list.filter((e) => e.change === "regressed").map((e) => e.internal_id);
  const total = list.length;
  const impactScore = total === 0 ? 0 : Math.round(((fixedIds.length - regressedIds.length) / total) * 100);

  return { total, byChange, bySeverityAfter, severityMoves, fixedIds, regressedIds, impactScore };
}

/** Cor semântica (classe de token) para cada tipo de mudança. */
export function changeTone(change: string): "default" | "secondary" | "destructive" | "outline" {
  if (change === "fixed") return "default";
  if (change === "regressed" || change === "new") return "destructive";
  if (change === "ignored") return "secondary";
  return "outline";
}
