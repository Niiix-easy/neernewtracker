import { describe, expect, it } from "vitest";
import {
  DEFAULT_RETENTION_ALERT_SETTINGS,
  type RetentionAlertSettings,
} from "@/lib/retention-alert-policy";
import {
  buildSimulatedRun,
  firstTriggeringOccurrence,
  plannedChannels,
  simulateRetentionAlert,
} from "@/lib/retention-alert-simulate";

const settings = (patch: Partial<RetentionAlertSettings> = {}): RetentionAlertSettings => ({
  ...DEFAULT_RETENTION_ALERT_SETTINGS,
  slack_webhook_url: "https://hooks.slack.com/services/x",
  ...patch,
});

describe("simulação de alerta do retention-cleanup", () => {
  it("monta execução sintética coerente com o status", () => {
    const run = buildSimulatedRun({ settings: settings(), status: "error", occurrences: 1 });
    expect(run.status).toBe("error");
    expect(run.tables_failed).toBe(1);
    expect(run.correlation_id).toContain("ret-sim-");
  });

  it("não alerta quando a execução simulada é saudável", () => {
    const res = simulateRetentionAlert({ settings: settings(), status: "success", occurrences: 1 });
    expect(res.wouldSend).toBe(false);
    expect(res.reason).toBe("healthy");
  });

  it("alerta em erro com limiar atingido", () => {
    const res = simulateRetentionAlert({
      settings: settings({ failure_threshold: 1, min_severity: "warning" }),
      status: "error",
      occurrences: 1,
      lastSentAt: null,
    });
    expect(res.wouldSend).toBe(true);
    expect(res.severity).toBe("error");
    expect(res.message.text).toContain("Correlation id");
  });

  it("respeita o limiar configurado", () => {
    const s = settings({ failure_threshold: 3 });
    expect(simulateRetentionAlert({ settings: s, status: "error", occurrences: 2 }).reason).toBe("threshold");
    expect(simulateRetentionAlert({ settings: s, status: "error", occurrences: 3 }).wouldSend).toBe(true);
    expect(firstTriggeringOccurrence(s)).toBe(3);
  });

  it("respeita o cooldown", () => {
    const now = new Date("2026-07-30T12:00:00Z");
    const res = simulateRetentionAlert({
      settings: settings({ cooldown_minutes: 30 }),
      status: "error",
      occurrences: 1,
      lastSentAt: new Date(now.getTime() - 60_000).toISOString(),
      now,
    });
    expect(res.wouldSend).toBe(false);
    expect(res.reason).toBe("throttled");
  });

  it("sem canais configurados não envia", () => {
    const res = simulateRetentionAlert({
      settings: settings({ slack_webhook_url: null, email_to: null, internal_enabled: false }),
      status: "error",
      occurrences: 5,
    });
    expect(res.reason).toBe("no_channel");
    expect(res.channels).toHaveLength(0);
  });

  it("lista canais planejados (slack + interno)", () => {
    const list = plannedChannels(settings({ internal_enabled: true }), true);
    expect(list.map((c) => c.channel)).toEqual(["slack", "internal"]);
  });

  it("usa e-mail quando configurado, em vez do canal interno", () => {
    const list = plannedChannels(settings({ email_to: "ops@x.com" }), true);
    expect(list.map((c) => c.channel)).toEqual(["slack", "email"]);
  });
});
