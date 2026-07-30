import { describe, it, expect } from "vitest";
import {
  buildReconRunStats,
  daysToRecompute,
  divergentEntries,
  reconRunHealth,
  reconRunHealthLabel,
  type ReconRunRow,
} from "@/lib/recon-schedule";
import type { ReconRow } from "@/lib/campaign-reconciliation";

function r(p: Partial<ReconRow>): ReconRow {
  return {
    day: p.day ?? "2026-07-29",
    source: p.source ?? "meta",
    events_raw: p.events_raw ?? 100,
    events_agg: p.events_agg ?? 100,
    sessions_raw: p.sessions_raw ?? 10,
    sessions_agg: p.sessions_agg ?? 10,
    events_diff: p.events_diff ?? 0,
    sessions_diff: p.sessions_diff ?? 0,
  };
}

function run(p: Partial<ReconRunRow>): ReconRunRow {
  return {
    id: "x",
    source: "cron",
    status: p.status ?? "success",
    days: 14,
    rows_total: 0,
    ok_count: 0,
    warn_count: p.warn_count ?? 0,
    critical_count: p.critical_count ?? 0,
    worst_drift_pct: 0,
    summary: null,
    error: null,
    started_at: "2026-07-30T03:40:00Z",
    finished_at: null,
    created_at: "2026-07-30T03:40:00Z",
  };
}

describe("recon schedule", () => {
  it("extrai divergentes ordenados por desvio", () => {
    const rows = [
      r({ day: "2026-07-28", events_diff: 50 }),
      r({ day: "2026-07-29", events_diff: 2 }),
      r({ day: "2026-07-27" }),
    ];
    const d = divergentEntries(rows);
    expect(d).toHaveLength(2);
    expect(d[0].day).toBe("2026-07-28");
  });

  it("resume estatísticas da execução", () => {
    const stats = buildReconRunStats([r({}), r({ day: "2026-07-28", events_diff: 40 })]);
    expect(stats.rows_total).toBe(2);
    expect(stats.ok_count).toBe(1);
    expect(stats.critical_count + stats.warn_count).toBe(1);
    expect(stats.worst_drift_pct).toBeGreaterThan(0);
  });

  it("classifica a saúde da execução", () => {
    expect(reconRunHealth(null)).toBe("unknown");
    expect(reconRunHealth(run({ status: "error" }))).toBe("error");
    expect(reconRunHealth(run({ critical_count: 1 }))).toBe("critical");
    expect(reconRunHealth(run({ warn_count: 1 }))).toBe("drift");
    expect(reconRunHealthLabel(reconRunHealth(run({})))).toBe("Sem divergências");
  });

  it("calcula a janela de recálculo pela divergência mais antiga", () => {
    const now = new Date("2026-07-30T12:00:00Z");
    const days = daysToRecompute(
      [{ day: "2026-07-27", source: "meta", events_diff: 5, sessions_diff: 0, driftPct: 5, severity: "warn" }],
      now,
    );
    expect(days).toBe(5);
    expect(daysToRecompute([], now)).toBe(0);
  });
});
