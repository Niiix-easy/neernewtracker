import { describe, expect, it } from "vitest";
import { buildAck, clampAckMinutes, describeAck, healthSignature, shouldSilence } from "./security-health-ack";

const modules = [
  { name: "scan", status: "down" },
  { name: "delivery", status: "ok" },
];

describe("healthSignature", () => {
  it("considera apenas módulos fora do ok", () => {
    expect(healthSignature(modules)).toBe("scan:down");
    expect(healthSignature([{ name: "scan", status: "ok" }])).toBe("ok");
  });
});

describe("clampAckMinutes", () => {
  it("limita a janela", () => {
    expect(clampAckMinutes(1)).toBe(5);
    expect(clampAckMinutes(99999)).toBe(1440);
    expect(clampAckMinutes("abc")).toBe(60);
  });
});

describe("shouldSilence", () => {
  const now = new Date("2026-07-31T12:00:00.000Z");
  const ack = buildAck({ minutes: 60, now, signature: "scan:down" });

  it("silencia dentro da janela e mesma condição", () => {
    expect(shouldSilence(ack, "scan:down", now).silenced).toBe(true);
  });

  it("não silencia quando a condição muda", () => {
    expect(shouldSilence(ack, "delivery:down", now).silenced).toBe(false);
  });

  it("não silencia após expirar", () => {
    const later = new Date(now.getTime() + 61 * 60_000);
    expect(shouldSilence(ack, "scan:down", later).silenced).toBe(false);
  });

  it("não silencia sem ack", () => {
    expect(shouldSilence(null, "scan:down", now).silenced).toBe(false);
    expect(describeAck(null)).toContain("Nenhum ack");
  });
});
