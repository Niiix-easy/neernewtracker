import { describe, it, expect } from "vitest";
import {
  driftPct,
  evaluateRecon,
  summarizeRecon,
  daysNeedingRecompute,
  severityFor,
  type ReconRow,
} from "./campaign-reconciliation";

function row(p: Partial<ReconRow>): ReconRow {
  const base: ReconRow = {
    day: "2026-07-30",
    source: "meta",
    events_raw: 100,
    events_agg: 100,
    sessions_raw: 10,
    sessions_agg: 10,
    events_diff: 0,
    sessions_diff: 0,
  };
  const merged = { ...base, ...p };
  return {
    ...merged,
    events_diff: p.events_diff ?? merged.events_raw - merged.events_agg,
    sessions_diff: p.sessions_diff ?? merged.sessions_raw - merged.sessions_agg,
  };
}

describe("Reconciliação de campanhas", () => {
  it("considera ok quando não há diferença", () => {
    expect(severityFor(row({}))).toBe("ok");
    expect(driftPct(row({}))).toBe(0);
  });

  it("marca crítico quando o agregado está ausente", () => {
    expect(severityFor(row({ events_agg: 0, sessions_agg: 0 }))).toBe("critical");
  });

  it("marca alerta em divergência pequena", () => {
    expect(severityFor(row({ events_raw: 100, events_agg: 98 }))).toBe("warn");
  });

  it("calcula o percentual de divergência", () => {
    expect(driftPct(row({ events_raw: 200, events_agg: 180 }))).toBe(10);
  });

  it("resume e lista dias que precisam de recálculo", () => {
    const rows = evaluateRecon([
      row({ day: "2026-07-29", events_agg: 0, sessions_agg: 0 }),
      row({ day: "2026-07-30" }),
    ]);
    const s = summarizeRecon(rows);
    expect(s.rows).toBe(2);
    expect(s.critical).toBe(1);
    expect(s.ok).toBe(1);
    expect(s.days).toBe(2);
    expect(daysNeedingRecompute(rows)).toEqual(["2026-07-29"]);
  });
});
