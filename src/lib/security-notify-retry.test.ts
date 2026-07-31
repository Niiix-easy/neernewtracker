import { describe, it, expect } from "vitest";
import {
  NOTIFY_RETRY,
  planAutoRetries,
  retryDelayMs,
  nextAttemptAt,
  summarizeRetryPlan,
  describeCandidate,
} from "./security-notify-retry";
import type { DeliveryRow } from "./security-notify-deliveries";

const row = (o: Partial<DeliveryRow>): DeliveryRow => ({
  id: o.id ?? crypto.randomUUID(),
  correlation_id: o.correlation_id ?? "sec-1",
  kind: o.kind ?? "new_findings",
  channel: o.channel ?? "slack",
  status: o.status ?? "failed",
  attempt: o.attempt ?? 1,
  created_at: o.created_at ?? "2026-07-31T00:00:00.000Z",
  ...o,
});

describe("security-notify-retry", () => {
  it("aplica backoff exponencial com teto", () => {
    expect(retryDelayMs(1)).toBe(NOTIFY_RETRY.baseDelayMs);
    expect(retryDelayMs(2)).toBe(NOTIFY_RETRY.baseDelayMs * 2);
    expect(retryDelayMs(50)).toBe(NOTIFY_RETRY.maxDelayMs);
    expect(nextAttemptAt("2026-07-31T00:00:00.000Z", 1)).toBe("2026-07-31T00:00:30.000Z");
  });

  it("marca como devido quando o backoff já passou", () => {
    const plan = planAutoRetries([row({ id: "a" })], "2026-07-31T01:00:00.000Z");
    expect(plan).toHaveLength(1);
    expect(plan[0].due).toBe(true);
    expect(plan[0].nextAttempt).toBe(2);
    expect(describeCandidate(plan[0])).toContain("tentativa 2");
  });

  it("mantém em espera dentro da janela de backoff", () => {
    const plan = planAutoRetries([row({ id: "a", attempt: 3 })], "2026-07-31T00:00:10.000Z");
    expect(plan[0].reason).toBe("waiting");
  });

  it("marca dead-letter ao atingir o limite de tentativas", () => {
    const plan = planAutoRetries(
      [row({ id: "a", attempt: NOTIFY_RETRY.maxAttempts })],
      "2026-08-01T00:00:00.000Z",
    );
    expect(plan[0].exhausted).toBe(true);
    expect(plan[0].due).toBe(false);
  });

  it("ignora correlation ids já entregues", () => {
    const plan = planAutoRetries(
      [row({ id: "a", attempt: 1 }), row({ id: "b", attempt: 2, status: "sent" })],
      "2026-08-01T00:00:00.000Z",
    );
    expect(plan).toHaveLength(0);
  });

  it("resume o plano", () => {
    const plan = planAutoRetries(
      [
        row({ id: "a", correlation_id: "c1" }),
        row({ id: "b", correlation_id: "c2", channel: "webhook", attempt: NOTIFY_RETRY.maxAttempts }),
      ],
      "2026-08-01T00:00:00.000Z",
    );
    const s = summarizeRetryPlan(plan);
    expect(s.total).toBe(2);
    expect(s.due).toBe(1);
    expect(s.exhausted).toBe(1);
    expect(s.correlations).toEqual(["c1", "c2"]);
  });
});
