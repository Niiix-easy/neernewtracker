import { describe, expect, it } from "vitest";
import {
  DEFAULT_SECURITY_RETENTION,
  normalizeRetention,
  retentionCutoffs,
  summarizePurge,
} from "./security-retention";

describe("security-retention", () => {
  it("aplica padrões e limites", () => {
    expect(normalizeRetention(null)).toEqual(DEFAULT_SECURITY_RETENTION);
    const cfg = normalizeRetention({ auditDays: 1, exportsDays: 99999, enabled: false });
    expect(cfg.auditDays).toBe(7);
    expect(cfg.exportsDays).toBe(3650);
    expect(cfg.enabled).toBe(false);
  });

  it("calcula cortes a partir de agora", () => {
    const now = new Date("2026-06-01T00:00:00.000Z");
    const cuts = retentionCutoffs(normalizeRetention({ deliveriesDays: 30 }), now);
    expect(cuts.deliveries).toBe("2026-05-02T00:00:00.000Z");
  });

  it("resume o expurgo", () => {
    const cfg = normalizeRetention({});
    expect(summarizePurge({ audit: 2, deliveries: 3, exports: 1, scanRuns: 0 }, cfg)).toContain("Expurgados 2");
    expect(summarizePurge({ audit: 0, deliveries: 0, exports: 0, scanRuns: 0 }, { ...cfg, enabled: false })).toContain(
      "desabilitada",
    );
  });
});
