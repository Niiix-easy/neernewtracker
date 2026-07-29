import { describe, it, expect } from "vitest";
import {
  DEFAULT_THRESHOLDS,
  buildAdminDeepLink,
  buildThresholdMessage,
  evaluateQueueThresholds,
  summarizeTrail,
  type AttemptEntry,
} from "./notification-thresholds";

describe("evaluateQueueThresholds", () => {
  it("não dispara quando abaixo do limite", () => {
    expect(
      evaluateQueueThresholds({ pending: 1, failed: 0 }, DEFAULT_THRESHOLDS, {
        pending: null,
        failed: null,
      }),
    ).toEqual([]);
  });

  it("dispara para pendentes e erros acima do limite", () => {
    const breaches = evaluateQueueThresholds(
      { pending: 999, failed: 999 },
      DEFAULT_THRESHOLDS,
      { pending: null, failed: null },
    );
    expect(breaches.map((b) => b.metric).sort()).toEqual(["failed", "pending"]);
  });

  it("respeita o cooldown do último alerta", () => {
    const recent = new Date(Date.now() - 60_000).toISOString();
    const breaches = evaluateQueueThresholds(
      { pending: 999, failed: 0 },
      { ...DEFAULT_THRESHOLDS, cooldownMinutes: 30 },
      { pending: recent, failed: null },
    );
    expect(breaches).toEqual([]);
  });

  it("não avalia quando desabilitado", () => {
    expect(
      evaluateQueueThresholds({ pending: 999, failed: 999 }, { ...DEFAULT_THRESHOLDS, enabled: false }, {
        pending: null,
        failed: null,
      }),
    ).toEqual([]);
  });
});

describe("buildThresholdMessage / deep link", () => {
  it("inclui correlation id e link para os filtros do admin", () => {
    const msg = buildThresholdMessage({
      breach: { metric: "failed", observed: 42, threshold: 10 },
      detectedAt: new Date().toISOString(),
      cooldownMinutes: 30,
    });
    expect(msg.correlationId).toContain("failed");
    expect(msg.deepLink).toContain("/admin/notification-queue");
    expect(msg.body).toContain("42");
  });

  it("gera deep link com filtros codificados", () => {
    const link = buildAdminDeepLink({ correlationId: "corr id", status: "failed" });
    expect(link).toContain("correlationId=corr%20id");
    expect(link).toContain("status=failed");
  });
});

describe("summarizeTrail", () => {
  it("soma backoff e conta falhas", () => {
    const attempts: AttemptEntry[] = [
      {
        id: "1",
        correlationId: "c",
        queueItemId: "q",
        kind: "k",
        attemptNo: 1,
        outcome: "error",
        statusAfter: "pending",
        backoffMs: 1000,
        nextAttemptAt: null,
        error: "boom",
        source: "cron",
        createdAt: new Date().toISOString(),
      },
      {
        id: "2",
        correlationId: "c",
        queueItemId: "q",
        kind: "k",
        attemptNo: 2,
        outcome: "delivered",
        statusAfter: "delivered",
        backoffMs: 2000,
        nextAttemptAt: null,
        error: null,
        source: "process",
        createdAt: new Date().toISOString(),
      },
    ];
    const s = summarizeTrail(attempts);
    expect(s.attempts).toBe(2);
    expect(s.totalBackoffMs).toBe(3000);
    expect(s.failures).toBe(1);
  });
});
