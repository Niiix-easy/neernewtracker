import { describe, it, expect } from "vitest";
import {
  buildSlaDays,
  summarizeSla,
  formatDurationMs,
  slaStatusLabel,
  DEFAULT_SLA_SETTINGS,
  type SlaRunLike,
} from "./rollup-sla";

let n = 0;
const run = (o: Partial<SlaRunLike> = {}): SlaRunLike => ({
  id: `run-${++n}`,
  source: "cron",
  status: "success",
  error: null,
  rows_upserted: 10,
  window_days: 7,
  started_at: "2026-01-01T03:05:00Z",
  finished_at: "2026-01-01T03:05:30Z",
  ...o,
});

describe("rollup-sla", () => {
  it("agrupa execuções por dia e mede o atraso contra o horário-alvo", () => {
    const days = buildSlaDays([run({ started_at: "2026-01-01T05:00:00Z", finished_at: "2026-01-01T05:00:10Z" })]);
    expect(days).toHaveLength(1);
    expect(days[0].delayHours).toBe(2);
    expect(days[0].withinSla).toBe(true);
  });

  it("marca dia fora do SLA quando o atraso ultrapassa o tolerado", () => {
    const days = buildSlaDays([run({ started_at: "2026-01-01T08:00:00Z", finished_at: "2026-01-01T08:00:10Z" })]);
    expect(days[0].withinSla).toBe(false);
  });

  it("conta falhas do dia", () => {
    const days = buildSlaDays([run({ status: "error", error: "boom" })]);
    expect(days[0].failures).toBe(1);
    expect(days[0].withinSla).toBe(false);
  });

  it("resume taxa de falhas e status geral", () => {
    const runs = [
      run({ started_at: "2026-01-01T03:10:00Z", finished_at: "2026-01-01T03:10:20Z" }),
      run({ started_at: "2026-01-02T03:10:00Z", finished_at: null, status: "error", error: "x" }),
    ];
    const summary = summarizeSla(buildSlaDays(runs), runs);
    expect(summary.totalRuns).toBe(2);
    expect(summary.failureRatePct).toBe(50);
    expect(summary.status).not.toBe("ok");
    expect(summary.headline).toBeTruthy();
  });

  it("retorna status desconhecido sem execuções", () => {
    const summary = summarizeSla([], [], DEFAULT_SLA_SETTINGS);
    expect(summary.status).toBe("unknown");
    expect(slaStatusLabel("unknown")).toBeTruthy();
  });

  it("formata durações", () => {
    expect(formatDurationMs(null)).toBe("—");
    expect(formatDurationMs(500)).toBe("500ms");
    expect(formatDurationMs(90000)).toBeTruthy();
  });
});
