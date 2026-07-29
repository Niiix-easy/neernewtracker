import { describe, it, expect } from "vitest";
import {
  decideRetry,
  describeRateLimit,
  buildExhaustedMessage,
  buildExhaustedCorrelationId,
  RETRY_WINDOW_MS,
  type RetryClaim,
} from "@/lib/notification-retry";

const T0 = Date.parse("2026-01-01T00:00:00.000Z");

function claim(over: Partial<RetryClaim> = {}): RetryClaim {
  return {
    correlationId: "corr-1",
    idempotencyKey: null,
    windowStartedAt: new Date(T0).toISOString(),
    attemptsInWindow: 1,
    lastResult: { requeued: 3, exhausted: 1, total: 4 },
    lastRunAt: new Date(T0).toISOString(),
    ...over,
  };
}

describe("rate limiting do reprocessamento", () => {
  it("executa quando não há claim anterior", () => {
    expect(decideRetry(null, null, T0).kind).toBe("run");
  });

  it("bloqueia um segundo pedido dentro da janela", () => {
    const d = decideRetry(claim(), null, T0 + 10_000);
    expect(d.kind).toBe("rate_limited");
    if (d.kind === "rate_limited") {
      expect(d.retryAfterMs).toBe(RETRY_WINDOW_MS - 10_000);
      expect(describeRateLimit(d.retryAfterMs)).toContain("50s");
    }
  });

  it("libera após o fim da janela e reinicia a contagem", () => {
    const d = decideRetry(claim(), null, T0 + RETRY_WINDOW_MS + 1);
    expect(d.kind).toBe("run");
    if (d.kind === "run") expect(d.attemptsInWindow).toBe(1);
  });
});

describe("idempotência", () => {
  it("reaproveita o resultado para a mesma chave", () => {
    const d = decideRetry(claim({ idempotencyKey: "k-1" }), "k-1", T0 + 5_000);
    expect(d.kind).toBe("replay");
    if (d.kind === "replay") expect(d.result.requeued).toBe(3);
  });

  it("chave diferente dentro da janela continua limitada", () => {
    const d = decideRetry(claim({ idempotencyKey: "k-1" }), "k-2", T0 + 5_000);
    expect(d.kind).toBe("rate_limited");
  });

  it("chave diferente fora da janela executa novamente", () => {
    const d = decideRetry(claim({ idempotencyKey: "k-1" }), "k-2", T0 + RETRY_WINDOW_MS + 10);
    expect(d.kind).toBe("run");
  });
});

describe("notificação de tentativas esgotadas", () => {
  it("inclui correlation_id de origem, tentativas e erro", () => {
    const msg = buildExhaustedMessage({
      correlationId: "corr-9",
      kind: "referral_reward_unlocked",
      attempts: 5,
      maxAttempts: 5,
      lastError: "timeout na entrega",
      detectedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(msg.correlationId).toBe(buildExhaustedCorrelationId("corr-9"));
    expect(msg.body).toContain("corr-9");
    expect(msg.body).toContain("5/5");
    expect(msg.body).toContain("timeout na entrega");
    expect(msg.payload.source_correlation_id).toBe("corr-9");
    expect(msg.payload.channel).toBe("in_app");
  });
});
