import { describe, it, expect } from "vitest";
import {
  DEFAULT_RETRY_POLICY,
  decideRollupRetry,
  formatBackoff,
  isRetryDue,
  retryBackoffMs,
  retryReasonLabel,
  type RetryAttemptLike,
} from "@/lib/rollup-retry";

const now = new Date("2026-07-30T12:00:00Z");

function attempt(minutesAgo: number, n = 1): RetryAttemptLike {
  return {
    job_kind: "rollup_requeue",
    job_ref: null,
    attempt_no: n,
    status: "failed",
    created_at: new Date(now.getTime() - minutesAgo * 60_000).toISOString(),
  };
}

describe("rollup retry", () => {
  it("aplica backoff exponencial limitado", () => {
    expect(retryBackoffMs(1)).toBe(60_000);
    expect(retryBackoffMs(2)).toBe(120_000);
    expect(retryBackoffMs(20)).toBe(DEFAULT_RETRY_POLICY.maxBackoffSeconds * 1000);
  });

  it("agenda nova tentativa quando dentro dos limites", () => {
    const d = decideRollupRetry([attempt(30)], { now });
    expect(d.shouldRetry).toBe(true);
    expect(d.attemptNo).toBe(2);
    expect(d.nextAttemptAt).toBe(new Date(now.getTime() + 120_000).toISOString());
  });

  it("respeita o limite de tentativas", () => {
    const d = decideRollupRetry([attempt(600), attempt(500), attempt(400)], { now });
    expect(d.shouldRetry).toBe(false);
    expect(d.reason).toBe("max_retries");
  });

  it("respeita o limite de recorrência na janela", () => {
    const history = Array.from({ length: 6 }, (_, i) => attempt(i + 1));
    const d = decideRollupRetry(history, { now });
    expect(d.reason).toBe("recurrence_limit");
  });

  it("não tenta quando já resolvido", () => {
    expect(decideRollupRetry([], { resolved: true, now }).reason).toBe("resolved");
  });

  it("verifica se a espera venceu", () => {
    expect(isRetryDue(null, now)).toBe(true);
    expect(isRetryDue(new Date(now.getTime() + 1000).toISOString(), now)).toBe(false);
    expect(isRetryDue(new Date(now.getTime() - 1000).toISOString(), now)).toBe(true);
  });

  it("formata rótulos", () => {
    expect(formatBackoff(500)).toBe("500ms");
    expect(formatBackoff(90_000)).toBe("1min 30s");
    expect(retryReasonLabel("max_retries")).toContain("Limite");
  });
});
