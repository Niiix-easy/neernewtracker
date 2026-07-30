import { describe, expect, it } from "vitest";
import {
  DEFAULT_RESCAN_PREFS,
  activeChannels,
  decideRescanNotification,
  describePrefs,
  isQuietTime,
  normalizeRescanPrefs,
} from "@/lib/security-rescan-prefs";

describe("security-rescan-prefs", () => {
  it("aplica defaults e limpa valores inválidos", () => {
    const p = normalizeRescanPrefs({
      min_severity: "nope" as never,
      frequency: "nunca" as never,
      quiet_hours_start: 99,
      quiet_days: [1, 1, 9, 3],
      slack_webhook_url: "   ",
    });
    expect(p.min_severity).toBe("warn");
    expect(p.frequency).toBe("immediate");
    expect(p.quiet_hours_start).toBeNull();
    expect(p.quiet_days).toEqual([1, 3]);
    expect(p.slack_webhook_url).toBeNull();
  });

  it("só considera canal ativo quando tem destino", () => {
    expect(activeChannels({ ...DEFAULT_RESCAN_PREFS, slack_enabled: true })).toEqual(["internal"]);
    expect(
      activeChannels({
        ...DEFAULT_RESCAN_PREFS,
        slack_enabled: true,
        slack_webhook_url: "https://hooks.slack.com/x",
        email_enabled: true,
        email_address: "ops@empresa.com",
      }),
    ).toEqual(["slack", "email", "internal"]);
  });

  it("bloqueia abaixo da severidade mínima", () => {
    const d = decideRescanNotification({ ...DEFAULT_RESCAN_PREFS, min_severity: "error" }, { severity: "warn" });
    expect(d.send).toBe(false);
    expect(d.reason).toBe("abaixo_da_severidade_minima");
  });

  it("respeita janela de silêncio e dias silenciosos", () => {
    const prefs = normalizeRescanPrefs({
      quiet_hours_start: 22,
      quiet_hours_end: 7,
      timezone: "UTC",
    });
    expect(isQuietTime(prefs, new Date("2026-07-30T23:30:00Z"))).toBe(true);
    expect(isQuietTime(prefs, new Date("2026-07-30T12:00:00Z"))).toBe(false);

    const byDay = normalizeRescanPrefs({ quiet_days: [4], timezone: "UTC" }); // quinta
    expect(isQuietTime(byDay, new Date("2026-07-30T12:00:00Z"))).toBe(true);
  });

  it("limita pela frequência e informa quando volta a valer", () => {
    const at = new Date("2026-07-30T12:00:00Z");
    const prefs = normalizeRescanPrefs({
      frequency: "hourly",
      last_notified_at: "2026-07-30T11:30:00Z",
      timezone: "UTC",
    });
    const d = decideRescanNotification(prefs, { severity: "error", at });
    expect(d.send).toBe(false);
    expect(d.reason).toBe("frequencia_limitada");
    expect(d.nextEligibleAt).toBe("2026-07-30T12:30:00.000Z");
  });

  it("libera quando tudo está ok", () => {
    const d = decideRescanNotification(
      normalizeRescanPrefs({ timezone: "UTC", frequency: "immediate" }),
      { severity: "critical", at: new Date("2026-07-30T12:00:00Z") },
    );
    expect(d).toMatchObject({ send: true, reason: "ok" });
  });

  it("bloqueia sem achados e sem canal", () => {
    expect(decideRescanNotification(DEFAULT_RESCAN_PREFS, { severity: "error", findings: 0 }).reason).toBe(
      "sem_achados",
    );
    expect(
      decideRescanNotification({ ...DEFAULT_RESCAN_PREFS, internal_enabled: false }, { severity: "error" }).reason,
    ).toBe("nenhum_canal_ativo");
  });

  it("descreve as preferências em texto legível", () => {
    expect(describePrefs(DEFAULT_RESCAN_PREFS)).toContain("internal");
    expect(describePrefs(DEFAULT_RESCAN_PREFS)).toContain("Imediata");
  });
});
