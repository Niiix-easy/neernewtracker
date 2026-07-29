import { describe, it, expect } from "vitest";
import {
  ALERT_RETRY,
  alertBackoffMs,
  computeChannelMetrics,
  decideRetry,
  isPermanentFailure,
} from "@/lib/alert-retry";
import { deliverWithRetry } from "@/lib/queue-alert-dispatch.server";

const noJitter = () => 0.5; // rnd=0.5 => jitter 0

describe("alert backoff", () => {
  it("cresce exponencialmente e respeita o teto", () => {
    expect(alertBackoffMs(1, noJitter)).toBe(1000);
    expect(alertBackoffMs(2, noJitter)).toBe(2000);
    expect(alertBackoffMs(3, noJitter)).toBe(4000);
    expect(alertBackoffMs(20, noJitter)).toBe(ALERT_RETRY.maxDelayMs);
  });

  it("aplica jitter dentro da faixa configurada", () => {
    expect(alertBackoffMs(3, () => 0)).toBe(Math.round(4000 * 0.8));
    expect(alertBackoffMs(3, () => 1)).toBe(Math.round(4000 * 1.2));
  });
});

describe("classificação de falha", () => {
  it("4xx (exceto 408/429) é permanente", () => {
    expect(isPermanentFailure(400)).toBe(true);
    expect(isPermanentFailure(403)).toBe(true);
    expect(isPermanentFailure(429)).toBe(false);
    expect(isPermanentFailure(408)).toBe(false);
    expect(isPermanentFailure(500)).toBe(false);
  });

  it("erros de payload/credencial são permanentes", () => {
    expect(isPermanentFailure(null, "invalid_token")).toBe(true);
    expect(isPermanentFailure(null, "ECONNRESET")).toBe(false);
  });
});

describe("decideRetry", () => {
  it("reagenda com backoff enquanto houver tentativas", () => {
    const d = decideRetry(1, 500, "boom", noJitter);
    expect(d).toEqual({ action: "retry", attempt: 2, delayMs: 1000 });
  });

  it("manda para dead-letter ao esgotar as tentativas", () => {
    expect(decideRetry(ALERT_RETRY.maxAttempts, 500, "boom", noJitter)).toEqual({
      action: "dead_letter",
      reason: "exhausted",
    });
  });

  it("manda para dead-letter imediatamente em falha permanente", () => {
    expect(decideRetry(1, 401, null, noJitter)).toEqual({
      action: "dead_letter",
      reason: "permanent",
    });
  });
});

/** Stub mínimo do client admin capturando os inserts. */
function stubAdmin() {
  const inserts: Record<string, any[]> = {};
  return {
    inserts,
    client: {
      from(table: string) {
        inserts[table] ??= [];
        return {
          insert: async (row: any) => {
            inserts[table].push(row);
            return { error: null };
          },
        };
      },
    } as any,
  };
}

describe("deliverWithRetry", () => {
  const fastCfg = { ...ALERT_RETRY, baseDelayMs: 1, maxDelayMs: 2, jitterRatio: 0 };

  it("registra a entrega bem sucedida na primeira tentativa", async () => {
    const { client, inserts } = stubAdmin();
    const res = await deliverWithRetry(
      client,
      {
        channel: "webhook",
        metric: "queue_error",
        correlationId: "corr-1",
        payload: {},
        send: async () => ({ ok: true, status: 200 }),
      },
      fastCfg,
    );
    expect(res).toMatchObject({ delivered: true, attempts: 1, deadLettered: false });
    expect(inserts.alert_delivery_attempts).toHaveLength(1);
    expect(inserts.alert_delivery_attempts[0].status).toBe("delivered");
  });

  it("repete com backoff e entrega na terceira tentativa", async () => {
    const { client, inserts } = stubAdmin();
    let n = 0;
    const res = await deliverWithRetry(
      client,
      {
        channel: "webhook",
        metric: "queue_error",
        correlationId: "corr-2",
        payload: {},
        send: async () => {
          n += 1;
          return n < 3 ? { ok: false, status: 503, error: "unavailable" } : { ok: true, status: 200 };
        },
      },
      fastCfg,
    );
    expect(res.delivered).toBe(true);
    expect(res.attempts).toBe(3);
    const statuses = inserts.alert_delivery_attempts.map((r) => r.status);
    expect(statuses).toEqual(["retrying", "retrying", "delivered"]);
    expect(inserts.alert_delivery_attempts[0].backoff_ms).toBeGreaterThan(0);
  });

  it("cai em dead-letter após esgotar tentativas", async () => {
    const { client, inserts } = stubAdmin();
    const res = await deliverWithRetry(
      client,
      {
        channel: "email",
        metric: "queue_pending",
        correlationId: "corr-3",
        payload: { to: "a@b.com" },
        send: async () => ({ ok: false, status: 500, error: "boom" }),
      },
      fastCfg,
    );
    expect(res).toMatchObject({ delivered: false, deadLettered: true });
    expect(res.attempts).toBe(fastCfg.maxAttempts);
    expect(inserts.alert_dead_letters).toHaveLength(1);
    expect(inserts.alert_dead_letters[0].last_error).toContain("exhausted");
  });

  it("não repete falha permanente", async () => {
    const { client, inserts } = stubAdmin();
    let calls = 0;
    const res = await deliverWithRetry(
      client,
      {
        channel: "webhook",
        metric: "queue_error",
        correlationId: "corr-4",
        payload: {},
        send: async () => {
          calls += 1;
          return { ok: false, status: 404, error: "channel_not_found" };
        },
      },
      fastCfg,
    );
    expect(calls).toBe(1);
    expect(res.deadLettered).toBe(true);
    expect(inserts.alert_dead_letters[0].last_error).toContain("permanent");
  });
});

describe("computeChannelMetrics", () => {
  it("agrega sucesso, retries e dead-letter por canal", () => {
    const now = new Date().toISOString();
    const rows = [
      { channel: "webhook", status: "retrying", attempt_no: 1, latency_ms: 100, created_at: now },
      { channel: "webhook", status: "delivered", attempt_no: 2, latency_ms: 200, created_at: now },
      { channel: "email", status: "dead_letter", attempt_no: 4, latency_ms: null, created_at: now },
    ];
    const [web, mail] = computeChannelMetrics(rows);
    expect(web.channel).toBe("webhook");
    expect(web.attempts).toBe(2);
    expect(web.successPct).toBe(50);
    expect(web.avgAttemptsToDeliver).toBe(2);
    expect(web.avgLatencyMs).toBe(200);
    expect(mail.deadLettered).toBe(1);
    expect(mail.successPct).toBe(0);
  });
});
