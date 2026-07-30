/**
 * MÓDULO INDEPENDENTE — Progresso do "Corrigir agora" da reconciliação.
 *
 * Máquina de etapas pura usada pela tela para mostrar o andamento
 * (reconciliar → analisar → recalcular → revalidar) e o resultado final.
 */

export type FixStepId = "reconcile" | "analyze" | "recompute" | "revalidate";

export type FixStepState = "pending" | "running" | "done" | "error" | "skipped";

export type FixStep = {
  id: FixStepId;
  label: string;
  state: FixStepState;
  detail: string | null;
  startedAt: string | null;
  finishedAt: string | null;
};

export const FIX_STEP_LABELS: Record<FixStepId, string> = {
  reconcile: "Executando reconciliação",
  analyze: "Analisando divergências",
  recompute: "Recalculando período divergente",
  revalidate: "Revalidando resultado",
};

export const FIX_STEP_ORDER: FixStepId[] = ["reconcile", "analyze", "recompute", "revalidate"];

export function initialFixSteps(): FixStep[] {
  return FIX_STEP_ORDER.map((id) => ({
    id,
    label: FIX_STEP_LABELS[id],
    state: "pending" as FixStepState,
    detail: null,
    startedAt: null,
    finishedAt: null,
  }));
}

export function updateFixStep(
  steps: FixStep[],
  id: FixStepId,
  patch: { state: FixStepState; detail?: string | null },
  now: Date = new Date(),
): FixStep[] {
  return steps.map((s) => {
    if (s.id !== id) return s;
    const iso = now.toISOString();
    return {
      ...s,
      state: patch.state,
      detail: patch.detail === undefined ? s.detail : patch.detail,
      startedAt: patch.state === "running" ? iso : s.startedAt,
      finishedAt: patch.state === "running" ? null : iso,
    };
  });
}

/** Percentual concluído (0-100) considerando etapas finalizadas ou puladas. */
export function fixProgressPct(steps: FixStep[]): number {
  if (steps.length === 0) return 0;
  const done = steps.filter((s) => s.state === "done" || s.state === "skipped").length;
  const running = steps.some((s) => s.state === "running") ? 0.5 : 0;
  return Math.min(100, Math.round(((done + running) / steps.length) * 100));
}

export function fixOverallState(steps: FixStep[]): "idle" | "running" | "done" | "error" {
  if (steps.some((s) => s.state === "error")) return "error";
  if (steps.some((s) => s.state === "running")) return "running";
  if (steps.every((s) => s.state === "done" || s.state === "skipped")) return "done";
  return "idle";
}

export function fixStepDurationMs(step: FixStep): number | null {
  if (!step.startedAt || !step.finishedAt) return null;
  return Date.parse(step.finishedAt) - Date.parse(step.startedAt);
}

export function fixResultSummary(steps: FixStep[]): string {
  const state = fixOverallState(steps);
  if (state === "error") {
    const failed = steps.find((s) => s.state === "error");
    return `Falhou em "${failed?.label ?? "etapa desconhecida"}": ${failed?.detail ?? "sem detalhe"}`;
  }
  if (state === "running") return "Em execução…";
  if (state === "done") {
    const recompute = steps.find((s) => s.id === "recompute");
    return recompute?.state === "skipped"
      ? "Nada a corrigir — dados consistentes."
      : `Correção concluída. ${recompute?.detail ?? ""}`.trim();
  }
  return "Aguardando execução.";
}
