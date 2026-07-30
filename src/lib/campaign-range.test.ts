import { describe, it, expect } from "vitest";
import { chunkRange, daysInRange, lastNDays, normalizeRange, addDays, isIsoDay } from "./campaign-range";

describe("Campaign range (recálculo incremental)", () => {
  it("normaliza janelas invertidas", () => {
    expect(normalizeRange("2026-07-10", "2026-07-01")).toEqual({ from: "2026-07-01", to: "2026-07-10" });
  });

  it("rejeita datas inválidas e janelas grandes", () => {
    expect(() => normalizeRange("10/07/2026", "2026-07-01")).toThrow(/inválidas/);
    expect(() => normalizeRange("2025-01-01", "2026-07-01")).toThrow(/180/);
  });

  it("conta dias inclusive", () => {
    expect(daysInRange({ from: "2026-07-01", to: "2026-07-01" })).toBe(1);
    expect(daysInRange({ from: "2026-07-01", to: "2026-07-07" })).toBe(7);
  });

  it("fatia em blocos sem sobreposição nem buraco", () => {
    const chunks = chunkRange({ from: "2026-07-01", to: "2026-07-10" }, 4);
    expect(chunks).toEqual([
      { from: "2026-07-01", to: "2026-07-04" },
      { from: "2026-07-05", to: "2026-07-08" },
      { from: "2026-07-09", to: "2026-07-10" },
    ]);
  });

  it("gera janela dos últimos N dias", () => {
    expect(lastNDays(7, new Date("2026-07-30T10:00:00Z"))).toEqual({ from: "2026-07-24", to: "2026-07-30" });
  });

  it("helpers de data", () => {
    expect(addDays("2026-07-30", 2)).toBe("2026-08-01");
    expect(isIsoDay("2026-13-40")).toBe(false);
  });
});
