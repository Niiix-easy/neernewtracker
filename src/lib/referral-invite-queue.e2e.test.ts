/**
 * E2E simulados: convite expirado e falha na fila.
 *
 * Garante que (1) o link de afiliado vale 24 horas, (2) o acesso concedido ao
 * indicado é somente leitura por 15 minutos e expira, e (3) a fila de
 * notificações faz retries antes de marcar erro definitivo.
 */
import { describe, it, expect } from "vitest";
import { INVITE_TTL_MS, REFERRED_ACCESS_MS } from "@/lib/referrals";
import { computeAccess } from "@/lib/access";
import {
  applyDeliveryAttempt,
  isDue,
  nextAttemptDelayMs,
  type QueuedNotification,
} from "@/lib/notification-queue";

const now = Date.parse("2026-07-27T12:00:00.000Z");

function inviteSubscription(endsAt: number) {
  return {
    provider: "referral",
    status: "trialing",
    current_period_end: new Date(endsAt).toISOString(),
    metadata: { source: "referral_invite" },
  };
}

describe("convite de afiliado — TTL e acesso", () => {
  it("link de convite expira em 24 horas", () => {
    expect(INVITE_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("acesso do indicado é somente leitura por 15 minutos", () => {
    expect(REFERRED_ACCESS_MS).toBe(15 * 60 * 1000);
    const a = computeAccess(inviteSubscription(now + REFERRED_ACCESS_MS), now);
    expect(a.mode).toBe("read_only");
    expect(a.readOnly).toBe(true);
  });

  it("convite expirado não libera escrita em nenhuma hipótese", () => {
    const a = computeAccess(inviteSubscription(now - 1), now);
    expect(a.mode).toBe("expired");
    expect(a.readOnly).toBe(true);
  });

  it("acesso normal (assinatura paga) continua com escrita liberada", () => {
    const a = computeAccess(
      { provider: "stripe", status: "active", current_period_end: null, metadata: {} },
      now,
    );
    expect(a.readOnly).toBe(false);
  });
});

describe("fila de notificações — falha e retries", () => {
  function queued(over: Partial<QueuedNotification> = {}): QueuedNotification {
    return {
      id: "q1",
      kind: "referral_reward_unlocked",
      sender: "NeerTracker · Afiliados",
      subject: "Meta atingida",
      body: "corpo",
      correlationId: "ref-abc-1",
      payload: { channel: "in_app" },
      status: "pending",
      attempts: 0,
      maxAttempts: 5,
      nextAttemptAt: new Date(now).toISOString(),
      ...over,
    };
  }

  it("reagenda 4 vezes com backoff crescente antes de marcar erro", () => {
    let item = queued();
    const delays: number[] = [];
    for (let i = 0; i < 4; i++) {
      item = applyDeliveryAttempt(item, { ok: false, error: "falha_temporaria" }, now);
      expect(item.status).toBe("pending");
      delays.push(new Date(item.nextAttemptAt).getTime() - now);
    }
    expect(delays).toEqual([1, 2, 3, 4].map((n) => nextAttemptDelayMs(n)));
    item = applyDeliveryAttempt(item, { ok: false, error: "falha_temporaria" }, now);
    expect(item.attempts).toBe(5);
    expect(item.status).toBe("failed");
    expect(item.lastError).toBe("falha_temporaria");
  });

  it("item reagendado não é reprocessado antes da hora", () => {
    const item = applyDeliveryAttempt(queued(), { ok: false, error: "x" }, now);
    expect(isDue(item, now)).toBe(false);
    expect(isDue(item, now + nextAttemptDelayMs(1))).toBe(true);
  });

  it("uma entrega bem-sucedida encerra a fila para o item", () => {
    const item = applyDeliveryAttempt(queued({ attempts: 2 }), { ok: true }, now);
    expect(item.status).toBe("delivered");
    expect(isDue(item, now + 10 * 60_000)).toBe(false);
  });
});
