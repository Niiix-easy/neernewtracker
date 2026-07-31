import { describe, it, expect } from "vitest";
import {
  scanHealth,
  deliveryHealth,
  overallStatus,
  httpStatusFor,
  buildHealthPayload,
} from "./security-health";

const NOW = Date.parse("2026-07-31T12:00:00.000Z");

describe("security-health", () => {
  it("scan ok dentro do intervalo esperado", () => {
    const h = scanHealth({ lastRunAt: "2026-07-31T06:00:00.000Z", lastRunStatus: "success" }, NOW);
    expect(h.status).toBe("ok");
  });

  it("scan degradado quando atrasado", () => {
    const h = scanHealth({ lastRunAt: "2026-07-30T00:00:00.000Z", lastRunStatus: "success" }, NOW);
    expect(h.status).toBe("degraded");
  });

  it("scan down sem execução ou com erro", () => {
    expect(scanHealth({}, NOW).status).toBe("down");
    expect(scanHealth({ lastRunAt: "2026-07-31T11:00:00.000Z", lastRunStatus: "error" }, NOW).status).toBe("down");
  });

  it("entregas: dead-letter derruba a saúde", () => {
    const h = deliveryHealth({ total: 10, sent: 8, failed: 1, pending: 0, exhausted: 1 }, NOW);
    expect(h.status).toBe("down");
  });

  it("entregas: falhas parciais degradam", () => {
    const h = deliveryHealth({ total: 10, sent: 8, failed: 2, pending: 0, exhausted: 0 }, NOW);
    expect(h.status).toBe("degraded");
  });

  it("agrega status e status HTTP", () => {
    const mods = [
      scanHealth({ lastRunAt: "2026-07-31T06:00:00.000Z", lastRunStatus: "success" }, NOW),
      deliveryHealth({ total: 5, sent: 5, failed: 0, pending: 0, exhausted: 0 }, NOW),
    ];
    expect(overallStatus(mods)).toBe("ok");
    expect(httpStatusFor("ok")).toBe(200);
    expect(httpStatusFor("down")).toBe(503);
    const payload = buildHealthPayload(mods, "sec-health-1");
    expect(payload.correlation_id).toBe("sec-health-1");
    expect(payload.modules).toHaveLength(2);
  });
});
