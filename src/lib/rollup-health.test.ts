import { describe, it, expect } from "vitest";
import {
  evaluateRollupHealth,
  hoursBetween,
  rollupHealthLabel,
  type RollupRunLike,
} from "./rollup-health";

const NOW = new Date("2026-07-30T12:00:00.000Z");

function run(p: Partial<RollupRunLike>): RollupRunLike {
  return {
    id: Math.random().toString(36).slice(2),
    source: "cron",
    status: "success",
    error: null,
    rows_upserted: 10,
    window_days: 7,
    started_at: "2026-07-30T03:10:00.000Z",
    finished_at: "2026-07-30T03:10:05.000Z",
    ...p,
  };
}

describe("Rollup Health", () => {
  it("marca saudável quando o último sucesso está dentro do limite", () => {
    const h = evaluateRollupHealth([run({})], { max_delay_hours: 26, auto_requeue: true, requeue_window_days: 7 }, NOW);
    expect(h.status).toBe("ok");
    expect(h.shouldRequeue).toBe(false);
  });

  it("detecta falha e expõe o detalhe do erro", () => {
    const h = evaluateRollupHealth(
      [run({ status: "error", error: "timeout no rollup", started_at: "2026-07-30T03:10:00.000Z" })],
      { max_delay_hours: 26, auto_requeue: true, requeue_window_days: 7 },
      NOW,
    );
    expect(h.status).toBe("failure");
    expect(h.detail).toBe("timeout no rollup");
    expect(h.shouldRequeue).toBe(true);
  });

  it("detecta atraso quando o último sucesso passou do limite", () => {
    const h = evaluateRollupHealth(
      [run({ started_at: "2026-07-28T03:10:00.000Z" })],
      { max_delay_hours: 26, auto_requeue: false, requeue_window_days: 7 },
      NOW,
    );
    expect(h.status).toBe("delay");
    expect(h.delayHours).toBeGreaterThan(26);
    expect(h.shouldRequeue).toBe(false);
  });

  it("retorna 'unknown' sem histórico", () => {
    expect(evaluateRollupHealth([], undefined, NOW).status).toBe("unknown");
  });

  it("usa a execução mais recente independente da ordem recebida", () => {
    const h = evaluateRollupHealth(
      [
        run({ started_at: "2026-07-29T03:10:00.000Z" }),
        run({ status: "error", error: "boom", started_at: "2026-07-30T03:10:00.000Z" }),
      ],
      undefined,
      NOW,
    );
    expect(h.status).toBe("failure");
    expect(h.lastSuccessAt).toBe("2026-07-29T03:10:00.000Z");
  });

  it("calcula horas e rótulos", () => {
    expect(hoursBetween("2026-07-30T06:00:00.000Z", NOW)).toBe(6);
    expect(hoursBetween(null, NOW)).toBeNull();
    expect(rollupHealthLabel("delay")).toBe("Atrasado");
  });
});
