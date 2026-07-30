import { describe, expect, it } from "vitest";
import {
  buildJobsHealth,
  classifyStatus,
  formatLatency,
  overviewJobs,
  type JobRow,
} from "@/lib/jobs-health";
import { alertLifecycle, lifecycleLabel, validateAlertNote } from "@/lib/sla-alerts";
import { buildAlertMessage, resolveTargets, slackPayload, summarizeDeliveries } from "@/lib/sla-notify";

const NOW = new Date("2026-07-30T12:00:00.000Z");

function job(p: Partial<JobRow>): JobRow {
  return {
    kind: "notification",
    status: "pending",
    createdAt: "2026-07-30T11:00:00.000Z",
    finishedAt: null,
    nextAttemptAt: null,
    attempts: 1,
    error: null,
    ref: "r1",
    logHref: "/admin/notification-queue",
    ...p,
  };
}

describe("jobs-health", () => {
  it("classifica os estados dos jobs", () => {
    expect(classifyStatus("queued")).toBe("pending");
    expect(classifyStatus("running")).toBe("running");
    expect(classifyStatus("failed")).toBe("failed");
    expect(classifyStatus("success")).toBe("done");
  });

  it("agrega backlog, falhas e latências por tipo", () => {
    const health = buildJobsHealth(
      [
        job({ status: "pending" }),
        job({ status: "failed", error: "timeout" }),
        job({ status: "sent", finishedAt: "2026-07-30T11:00:05.000Z" }),
        job({ kind: "rollup_retry", status: "pending", nextAttemptAt: "2026-07-30T12:30:00.000Z" }),
      ],
      NOW,
    );
    const notif = health.find((h) => h.kind === "notification")!;
    expect(notif.total).toBe(3);
    expect(notif.failed).toBe(1);
    expect(notif.failureRatePct).toBeCloseTo(33.3, 1);
    expect(notif.avgLatencyMs).toBe(5000);
    expect(notif.oldestPendingMinutes).toBe(60);
    expect(notif.status).toBe("critical");
    expect(notif.lastError).toBe("timeout");

    const retry = health.find((h) => h.kind === "rollup_retry")!;
    expect(retry.nextAttemptAt).toBe("2026-07-30T12:30:00.000Z");
  });

  it("identifica o gargalo e o estado geral", () => {
    const health = buildJobsHealth(
      [job({ status: "pending" }), job({ status: "pending" }), job({ kind: "campaign_export", status: "success", finishedAt: "2026-07-30T11:00:01.000Z" })],
      NOW,
    );
    const o = overviewJobs(health);
    expect(o.totalPending).toBe(2);
    expect(o.bottleneck?.kind).toBe("notification");
    expect(["warn", "critical"]).toContain(o.overall);
  });

  it("formata latências legíveis", () => {
    expect(formatLatency(null)).toBe("—");
    expect(formatLatency(500)).toBe("500 ms");
    expect(formatLatency(1500)).toBe("1.5 s");
    expect(formatLatency(120000)).toBe("2.0 min");
  });
});

describe("ciclo de vida dos alertas de SLA", () => {
  it("deriva o estado a partir das flags", () => {
    expect(alertLifecycle({ acknowledged: false, resolved: false })).toBe("open");
    expect(alertLifecycle({ acknowledged: true, resolved: false })).toBe("acknowledged");
    expect(alertLifecycle({ acknowledged: true, resolved: true })).toBe("resolved");
    expect(lifecycleLabel("resolved")).toBe("Resolvido");
  });

  it("exige observação ao resolver e aceita vazio ao reconhecer", () => {
    expect(validateAlertNote("", "ack")).toBeNull();
    expect(validateAlertNote("", "resolve")).toBeTruthy();
    expect(validateAlertNote("corrigido o cron", "resolve")).toBeNull();
    expect(validateAlertNote("x".repeat(501), "ack")).toBeTruthy();
  });
});

describe("destinos de notificação de SLA", () => {
  it("resolve apenas canais configurados corretamente", () => {
    const targets = resolveTargets({
      notify_channels: ["internal", "email", "slack", "webhook"],
      notify_email: "ops@empresa.com",
      notify_slack_webhook: "https://hooks.slack.com/services/x",
      notify_webhook_url: null,
    });
    expect(targets.map((t) => t.channel)).toEqual(["internal", "email", "slack"]);
  });

  it("monta mensagem e resumo de entregas", () => {
    const msg = buildAlertMessage({
      profile_name: "Rollup diário",
      condition: "atraso 5h > 3h",
      severity: "critical",
    } as never);
    expect(msg.subject).toContain("Rollup diário");
    expect(slackPayload(msg).text).toContain("Rollup diário");
    expect(summarizeDeliveries([
      { channel: "slack", ok: true, detail: "HTTP 200" },
      { channel: "email", ok: false, detail: "erro" },
    ])).toEqual({
      sent: 1,
      failed: 1,
      channels: ["slack", "email"],
    });
  });
});
