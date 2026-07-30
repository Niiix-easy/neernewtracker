import { describe, it, expect } from "vitest";
import {
  resolveBaselineRun,
  recomputeNewFindings,
  describeBaseline,
  validateBaselineRef,
  DEFAULT_BASELINE,
} from "./security-baseline-ref";
import type { ScanRunRow } from "./security-scan-history";

const snap = (list: Array<[string, string, string?, boolean?]>) =>
  list.map(([internal_id, severity, status = "open", accepted = false]) => ({
    internal_id,
    scanner_name: "agent_security",
    finding_name: internal_id,
    severity,
    status,
    accepted,
  }));

const run = (p: Partial<ScanRunRow>): ScanRunRow => ({
  id: p.id ?? "r1",
  correlation_id: p.correlation_id ?? "sec-1",
  source: "manual",
  status: "completed",
  started_at: p.started_at ?? "2026-07-30T10:00:00Z",
  finished_at: null,
  total_findings: 0,
  remaining_findings: p.remaining_findings ?? 0,
  accepted_findings: 0,
  snapshot: p.snapshot ?? [],
});

describe("security-baseline-ref", () => {
  it("usa a execução anterior no modo latest, ignorando a atual", () => {
    const runs = [
      run({ id: "atual", started_at: "2026-07-30T12:00:00Z" }),
      run({ id: "anterior", started_at: "2026-07-29T12:00:00Z" }),
    ];
    expect(resolveBaselineRun(runs, DEFAULT_BASELINE, "atual")?.id).toBe("anterior");
  });

  it("resolve execução escolhida por id ou correlation id", () => {
    const runs = [run({ id: "a", correlation_id: "sec-a" }), run({ id: "b", correlation_id: "sec-b" })];
    expect(resolveBaselineRun(runs, { mode: "run", run_id: "b" })?.id).toBe("b");
    expect(resolveBaselineRun(runs, { mode: "run", correlation_id: "sec-a" })?.id).toBe("a");
    expect(resolveBaselineRun(runs, { mode: "run" })).toBeNull();
  });

  it("classifica achados novos, agravados e reabertos", () => {
    const news = recomputeNewFindings({
      current: snap([
        ["novo", "error"],
        ["agravado", "error"],
        ["reaberto", "warn"],
        ["igual", "warn"],
      ]),
      baseline: snap([
        ["agravado", "warn"],
        ["reaberto", "warn", "fixed"],
        ["igual", "warn"],
      ]),
    });
    expect(news.map((n) => n.internal_id)).toEqual(["agravado", "novo", "reaberto"]);
    expect(news.find((n) => n.internal_id === "novo")!.reason).toBe("not_in_baseline");
    expect(news.find((n) => n.internal_id === "agravado")!.reason).toBe("severity_increased");
    expect(news.find((n) => n.internal_id === "reaberto")!.reason).toBe("reopened");
  });

  it("nunca considera aceito ou fechado como novo", () => {
    const news = recomputeNewFindings({
      current: snap([
        ["aceito", "error", "open", true],
        ["fechado", "error", "fixed"],
      ]),
      baseline: [],
    });
    expect(news).toEqual([]);
  });

  it("respeita lista manual de exclusão", () => {
    const news = recomputeNewFindings({
      current: snap([["x", "error"]]),
      baseline: [],
      manualIds: ["x"],
    });
    expect(news).toEqual([]);
  });

  it("valida a referência e descreve", () => {
    expect(validateBaselineRef({ mode: "run" })).toContain("escolha a execução de referência");
    expect(validateBaselineRef({ mode: "latest" })).toEqual([]);
    expect(describeBaseline({ mode: "latest" }, null)).toMatch(/Nenhuma execução/);
    expect(describeBaseline({ mode: "latest" }, run({ correlation_id: "sec-9" }))).toContain("sec-9");
  });
});
