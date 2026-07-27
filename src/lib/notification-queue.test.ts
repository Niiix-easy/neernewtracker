/**
 * E2E simulado: bater 10 indicações em 30 dias e conferir remetente, assunto
 * e conteúdo da notificação INTERNA antes de habilitar em produção.
 * Nenhum e-mail externo é enviado pela aplicação.
 */
import { describe, it, expect } from "vitest";
import {
  applyDeliveryAttempt,
  buildReferralCorrelationId,
  buildReferralRewardMessage,
  isDue,
  nextAttemptDelayMs,
  NOTIFICATION_SENDER,
  REFERRAL_REWARD_KIND,
  type QueuedNotification,
} from "@/lib/notification-queue";

const cycleStart = "2026-07-01T12:00:00.000Z";
const cycleEnd = "2026-07-31T12:00:00.000Z";
const rewardedAt = "2026-07-20T15:30:00.000Z";

function message() {
  return buildReferralRewardMessage({
    referrals: 10,
    goal: 10,
    cycleStartedAt: cycleStart,
    cycleEndsAt: cycleEnd,
    rewardedAt,
    subscriptionEndsAt: "2026-08-19T15:30:00.000Z",
    correlationId: buildReferralCorrelationId("11111111-2222-3333-4444-555555555555", rewardedAt),
  });
}

function queued(overrides: Partial<QueuedNotification> = {}): QueuedNotification {
  const m = message();
  return {
    id: "n1",
    kind: m.kind,
    sender: m.sender,
    subject: m.subject,
    body: m.body,
    correlationId: m.correlationId,
    payload: m.payload,
    status: "pending",
    attempts: 0,
    maxAttempts: 5,
    nextAttemptAt: "2026-07-20T15:30:00.000Z",
    ...overrides,
  };
}

describe("notificação de recompensa de afiliado (in-app)", () => {
  it("usa o remetente interno e o assunto da meta atingida", () => {
    const m = message();
    expect(m.kind).toBe(REFERRAL_REWARD_KIND);
    expect(m.sender).toBe(NOTIFICATION_SENDER);
    expect(m.subject).toBe("Meta de 10 indicações atingida — assinatura liberada");
  });

  it("conteúdo traz ciclo, datas, correlation id e deixa claro que não há e-mail", () => {
    const m = message();
    expect(m.body).toContain("10 de 10 indicações válidas");
    expect(m.body).toContain("janela de 30 dias, não cumulativa");
    expect(m.body).toContain(m.correlationId);
    expect(m.body).toContain("nenhum e-mail é enviado");
    expect(m.payload.channel).toBe("in_app");
  });

  it("correlation id é determinístico por ciclo (evita duplicidade)", () => {
    const a = buildReferralCorrelationId("abc-def", rewardedAt);
    const b = buildReferralCorrelationId("abc-def", rewardedAt);
    expect(a).toBe(b);
    expect(a).not.toBe(buildReferralCorrelationId("abc-def", cycleEnd));
  });

  it("entrega bem-sucedida marca como delivered", () => {
    const out = applyDeliveryAttempt(queued(), { ok: true }, Date.parse(rewardedAt));
    expect(out.status).toBe("delivered");
    expect(out.attempts).toBe(1);
    expect(out.deliveredAt).toBe(rewardedAt);
  });

  it("falha reagenda com backoff exponencial e falha em definitivo após o limite", () => {
    let item = queued();
    const now = Date.parse(rewardedAt);
    item = applyDeliveryAttempt(item, { ok: false, error: "boom" }, now);
    expect(item.status).toBe("pending");
    expect(new Date(item.nextAttemptAt).getTime()).toBe(now + nextAttemptDelayMs(1));
    for (let i = 0; i < 4; i++) {
      item = applyDeliveryAttempt(item, { ok: false, error: "boom" }, now);
    }
    expect(item.attempts).toBe(5);
    expect(item.status).toBe("failed");
    expect(item.lastError).toBe("boom");
  });

  it("backoff respeita o teto de 30 minutos", () => {
    expect(nextAttemptDelayMs(1)).toBe(30_000);
    expect(nextAttemptDelayMs(2)).toBe(60_000);
    expect(nextAttemptDelayMs(20)).toBe(30 * 60_000);
  });

  it("isDue só libera itens pendentes e vencidos", () => {
    const now = Date.parse(rewardedAt);
    expect(isDue(queued(), now)).toBe(true);
    expect(isDue(queued({ status: "delivered" }), now)).toBe(false);
    expect(isDue(queued({ nextAttemptAt: "2026-07-20T16:00:00.000Z" }), now)).toBe(false);
  });
});
