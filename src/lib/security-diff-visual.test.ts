import { describe, expect, it } from "vitest";
import { buildDiffVisualSummary, changeTone } from "@/lib/security-diff-visual";

const e = (internal_id: string, change: string, before: string | null, after: string | null) => ({
  internal_id,
  scanner_name: "supabase_lov",
  change,
  before: before ? { status: "open", severity: before } : null,
  after: after ? { status: change === "fixed" ? "fixed" : "open", severity: after } : null,
});

describe("buildDiffVisualSummary", () => {
  const entries = [
    e("a", "fixed", "error", "error"),
    e("b", "fixed", "warn", "warn"),
    e("c", "regressed", "warn", "error"),
    e("d", "unchanged", "warn", "warn"),
  ];

  it("agrupa por tipo de mudança com percentuais", () => {
    const s = buildDiffVisualSummary(entries);
    expect(s.total).toBe(4);
    expect(s.byChange[0]).toMatchObject({ key: "fixed", count: 2, pct: 50 });
    expect(s.fixedIds).toEqual(["a", "b"]);
    expect(s.regressedIds).toEqual(["c"]);
  });

  it("agrupa por severidade final", () => {
    const s = buildDiffVisualSummary(entries);
    expect(s.bySeverityAfter.find((b) => b.key === "error")?.count).toBe(2);
  });

  it("detecta movimentos de severidade com direção", () => {
    const s = buildDiffVisualSummary(entries);
    expect(s.severityMoves).toEqual([{ internal_id: "c", from: "warn", to: "error", direction: "up" }]);
  });

  it("calcula o placar de impacto", () => {
    expect(buildDiffVisualSummary(entries).impactScore).toBe(25);
    expect(buildDiffVisualSummary([]).impactScore).toBe(0);
  });

  it("mapeia tons por tipo de mudança", () => {
    expect(changeTone("fixed")).toBe("default");
    expect(changeTone("regressed")).toBe("destructive");
    expect(changeTone("unchanged")).toBe("outline");
  });
});
