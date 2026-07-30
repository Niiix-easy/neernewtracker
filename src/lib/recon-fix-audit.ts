/**
 * MÓDULO INDEPENDENTE — Auditoria das execuções manuais do "Corrigir agora".
 * Lógica pura de formatação/resumo (sem banco).
 */
import type { FixStep } from "@/lib/recon-fix";

export type ReconFixAuditRow = {
  id: string;
  actor_user_id: string;
  actor_email: string | null;
  correlation_id: string;
  window_days: number;
  recompute_days: number | null;
  divergences_found: number;
  divergences_remaining: number | null;
  rows_upserted: number | null;
  steps: { id: string; label: string; state: string; durationMs: number | null; detail?: string | null }[];
  result: string;
  error: string | null;
  duration_ms: number | null;
  created_at: string;
};

export function resultLabel(result: string): string {
  switch (result) {
    case "success":
      return "Sucesso";
    case "partial":
      return "Parcial";
    case "error":
      return "Erro";
    default:
      return result;
  }
}

export function resultTone(result: string): "success" | "warning" | "danger" {
  if (result === "success") return "success";
  if (result === "partial") return "warning";
  return "danger";
}

/** Deriva o resultado final a partir das etapas e das divergências restantes. */
export function deriveFixResult(steps: FixStep[], divergencesRemaining: number | null): "success" | "partial" | "error" {
  if (steps.some((s) => s.state === "error")) return "error";
  if (steps.some((s) => s.state === "pending" || s.state === "running")) return "partial";
  if ((divergencesRemaining ?? 0) > 0) return "partial";
  return "success";
}

/** Converte as etapas da UI para o formato persistido na auditoria. */
export function serializeSteps(steps: FixStep[]): ReconFixAuditRow["steps"] {
  return steps.map((s) => ({
    id: s.id,
    label: s.label,
    state: s.state,
    durationMs: s.startedAt && s.finishedAt ? Date.parse(s.finishedAt) - Date.parse(s.startedAt) : null,
    detail: s.detail ?? null,
  }));
}

export type ReconFixAuditSummary = {
  total: number;
  success: number;
  partial: number;
  errors: number;
  avgDurationMs: number | null;
  lastAt: string | null;
};

export function summarizeReconFixAudit(rows: ReconFixAuditRow[]): ReconFixAuditSummary {
  const durations = rows.map((r) => r.duration_ms).filter((d): d is number => typeof d === "number");
  return {
    total: rows.length,
    success: rows.filter((r) => r.result === "success").length,
    partial: rows.filter((r) => r.result === "partial").length,
    errors: rows.filter((r) => r.result === "error").length,
    avgDurationMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
    lastAt: rows.length ? rows.map((r) => r.created_at).sort().at(-1)! : null,
  };
}

export function reconFixAuditToCsv(rows: ReconFixAuditRow[]): string {
  const head = [
    "created_at",
    "actor_email",
    "correlation_id",
    "window_days",
    "recompute_days",
    "divergences_found",
    "divergences_remaining",
    "rows_upserted",
    "result",
    "duration_ms",
    "error",
    "steps",
  ];
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = rows.map((r) =>
    [
      r.created_at,
      r.actor_email,
      r.correlation_id,
      r.window_days,
      r.recompute_days,
      r.divergences_found,
      r.divergences_remaining,
      r.rows_upserted,
      r.result,
      r.duration_ms,
      r.error,
      (r.steps ?? []).map((s) => `${s.label}:${s.state}`).join(" | "),
    ]
      .map(esc)
      .join(","),
  );
  return [head.join(","), ...lines].join("\n");
}
