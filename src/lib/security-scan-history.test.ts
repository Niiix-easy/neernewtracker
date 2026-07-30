import { describe, expect, it } from "vitest";
import {
  buildDiffCsv,
  diffCounts,
  diffRuns,
  filterRuns,
  normalizeSnapshot,
  pickPreviousRun,
  searchAndSortDiff,
  type ScanRunRow,
} from "./security-scan-history";

const snap = (
  items: Array<Partial<{ internal_id: string; severity: string; accepted: boolean; status: string }>>,
) => items.map((i) => ({ internal_id: "x", severity: "warn", status: "open", accepted: false, ...i }));

describe("security-scan-history", () => {
  it("normaliza snapshot ignorando entradas inválidas", () => {
    expect(normalizeSnapshot([{ internal_id: "a" }, null, { severity: "warn" }, 5])).toHaveLength(1);
    expect(normalizeSnapshot("nope")).toEqual([]);
  });

  it("detecta adicionados, removidos e mudança de severidade", () => {
    const rows = diffRuns(
      snap([{ internal_id: "a", severity: "warn" }, { internal_id: "b" }]),
      snap([{ internal_id: "a", severity: "error" }, { internal_id: "c" }]),
    );
    const byId = Object.fromEntries(rows.map((r) => [r.internal_id, r.change]));
    expect(byId.a).toBe("severity_changed");
    expect(byId.b).toBe("removed");
    expect(byId.c).toBe("added");
  });

  it("detecta aceite e revogação", () => {
    const rows = diffRuns(
      snap([{ internal_id: "a", accepted: false }]),
      snap([{ internal_id: "a", accepted: true }]),
    );
    expect(rows[0].change).toBe("accepted");
    const back = diffRuns(
      snap([{ internal_id: "a", accepted: true }]),
      snap([{ internal_id: "a", accepted: false }]),
    );
    expect(back[0].change).toBe("unaccepted");
  });

  it("busca e ordena o diff por severidade", () => {
    const rows = diffRuns(
      snap([]),
      snap([
        { internal_id: "low", severity: "info" },
        { internal_id: "high", severity: "error" },
      ]),
    );
    const sorted = searchAndSortDiff(rows, { sort: "severity" });
    expect(sorted[0].internal_id).toBe("high");
    expect(searchAndSortDiff(rows, { query: "low" })).toHaveLength(1);
    expect(searchAndSortDiff(rows, { change: "removed" })).toHaveLength(0);
  });

  it("conta as mudanças e gera CSV com cabeçalho", () => {
    const rows = diffRuns(snap([{ internal_id: "a" }]), snap([]));
    expect(diffCounts(rows).removed).toBe(1);
    expect(buildDiffCsv(rows).split("\n")[0]).toContain("internal_id");
  });

  it("filtra execuções e escolhe a anterior", () => {
    const runs: ScanRunRow[] = [
      {
        id: "r2",
        correlation_id: "cid-2",
        source: "scheduled",
        status: "completed",
        started_at: "2026-07-30T10:00:00Z",
        finished_at: null,
        total_findings: 3,
        remaining_findings: 1,
        accepted_findings: 2,
        snapshot: [],
      },
      {
        id: "r1",
        correlation_id: "cid-1",
        source: "manual",
        status: "completed",
        started_at: "2026-07-29T10:00:00Z",
        finished_at: null,
        total_findings: 3,
        remaining_findings: 3,
        accepted_findings: 0,
        snapshot: [],
      },
    ];
    expect(filterRuns(runs, { query: "cid-1" })).toHaveLength(1);
    expect(filterRuns(runs, { source: "scheduled" })).toHaveLength(1);
    expect(pickPreviousRun(runs, "r2")?.id).toBe("r1");
    expect(pickPreviousRun(runs, "r1")).toBeNull();
  });
});
