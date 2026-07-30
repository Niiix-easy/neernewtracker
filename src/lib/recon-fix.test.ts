import { describe, it, expect } from "vitest";
import {
  fixOverallState,
  fixProgressPct,
  fixResultSummary,
  fixStepDurationMs,
  initialFixSteps,
  updateFixStep,
} from "./recon-fix";

describe("recon-fix", () => {
  it("começa com todas as etapas pendentes", () => {
    const steps = initialFixSteps();
    expect(steps).toHaveLength(4);
    expect(fixOverallState(steps)).toBe("idle");
    expect(fixProgressPct(steps)).toBe(0);
  });

  it("marca etapa em execução e calcula progresso parcial", () => {
    let steps = initialFixSteps();
    steps = updateFixStep(steps, "reconcile", { state: "running" });
    expect(fixOverallState(steps)).toBe("running");
    expect(fixProgressPct(steps)).toBe(13);
  });

  it("calcula duração da etapa concluída", () => {
    let steps = initialFixSteps();
    steps = updateFixStep(steps, "reconcile", { state: "running" }, new Date("2026-01-01T00:00:00Z"));
    steps = updateFixStep(steps, "reconcile", { state: "done" }, new Date("2026-01-01T00:00:02Z"));
    expect(fixStepDurationMs(steps[0])).toBe(2000);
  });

  it("resume sucesso sem divergências como nada a corrigir", () => {
    let steps = initialFixSteps();
    for (const id of ["reconcile", "analyze"] as const) {
      steps = updateFixStep(steps, id, { state: "done" });
    }
    steps = updateFixStep(steps, "recompute", { state: "skipped" });
    steps = updateFixStep(steps, "revalidate", { state: "skipped" });
    expect(fixOverallState(steps)).toBe("done");
    expect(fixProgressPct(steps)).toBe(100);
    expect(fixResultSummary(steps)).toContain("Nada a corrigir");
  });

  it("propaga erro com etapa e detalhe", () => {
    let steps = initialFixSteps();
    steps = updateFixStep(steps, "reconcile", { state: "error", detail: "timeout" });
    expect(fixOverallState(steps)).toBe("error");
    expect(fixResultSummary(steps)).toContain("timeout");
  });
});
