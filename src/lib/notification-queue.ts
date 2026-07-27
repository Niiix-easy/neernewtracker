/**
 * Fila de notificações INTERNAS da aplicação.
 *
 * IMPORTANTE: não existe envio de e-mail externo em nenhum ponto do produto.
 * O "remetente/assunto/conteúdo" abaixo são apenas os campos da mensagem
 * mostrada dentro do app (sino de notificações + página de afiliados).
 *
 * Este módulo é puro (sem backend) para permitir testes determinísticos.
 */

export const NOTIFICATION_SENDER = "NeerTracker · Afiliados";
export const NOTIFICATION_MAX_ATTEMPTS = 5;
export const NOTIFICATION_BASE_DELAY_MS = 30_000;

export type QueuedNotificationStatus = "pending" | "delivered" | "failed";

export type QueuedNotification = {
  id: string;
  kind: string;
  sender: string;
  subject: string;
  body: string;
  correlationId: string;
  payload: Record<string, unknown>;
  status: QueuedNotificationStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  lastError?: string | null;
  deliveredAt?: string | null;
  readAt?: string | null;
};

export type ReferralRewardMessageInput = {
  /** Quantas indicações válidas fecharam o ciclo (normalmente 10). */
  referrals: number;
  goal: number;
  cycleStartedAt: string;
  cycleEndsAt: string;
  rewardedAt: string;
  /** Fim da assinatura liberada. */
  subscriptionEndsAt: string;
  correlationId: string;
};

export type NotificationMessage = {
  kind: string;
  sender: string;
  subject: string;
  body: string;
  correlationId: string;
  payload: Record<string, unknown>;
};

export const REFERRAL_REWARD_KIND = "referral_reward_unlocked";

function fmt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("pt-BR", { timeZone: "UTC", dateStyle: "short", timeStyle: "short" });
}

/** Monta a notificação in-app de "meta batida / assinatura liberada". */
export function buildReferralRewardMessage(input: ReferralRewardMessageInput): NotificationMessage {
  const subject = `Meta de ${input.goal} indicações atingida — assinatura liberada`;
  const body = [
    `Parabéns! Você registrou ${input.referrals} de ${input.goal} indicações válidas e sua assinatura foi liberada.`,
    "",
    `Ciclo: ${fmt(input.cycleStartedAt)} até ${fmt(input.cycleEndsAt)} (janela de 30 dias, não cumulativa).`,
    `Liberado em: ${fmt(input.rewardedAt)}.`,
    `Assinatura válida até: ${fmt(input.subscriptionEndsAt)}.`,
    `Correlation ID: ${input.correlationId}`,
    "",
    "Esta é uma notificação interna do aplicativo — nenhum e-mail é enviado.",
  ].join("\n");

  return {
    kind: REFERRAL_REWARD_KIND,
    sender: NOTIFICATION_SENDER,
    subject,
    body,
    correlationId: input.correlationId,
    payload: {
      referrals: input.referrals,
      goal: input.goal,
      cycleStartedAt: input.cycleStartedAt,
      cycleEndsAt: input.cycleEndsAt,
      rewardedAt: input.rewardedAt,
      subscriptionEndsAt: input.subscriptionEndsAt,
      correlationId: input.correlationId,
      channel: "in_app",
    },
  };
}

/** Correlation id determinístico por ciclo (evita duplicar a notificação). */
export function buildReferralCorrelationId(userId: string, rewardedAt: string): string {
  const stamp = new Date(rewardedAt).getTime();
  return `ref-${userId.replace(/-/g, "").slice(0, 12)}-${Number.isFinite(stamp) ? stamp : 0}`;
}

/** Backoff exponencial com teto de 30 minutos. */
export function nextAttemptDelayMs(attempts: number, base = NOTIFICATION_BASE_DELAY_MS): number {
  const exp = base * Math.pow(2, Math.max(0, attempts - 1));
  return Math.min(exp, 30 * 60_000);
}

export type DeliveryOutcome =
  | { ok: true }
  | { ok: false; error: string };

/** Aplica o resultado de uma tentativa de entrega e devolve o novo estado. */
export function applyDeliveryAttempt(
  item: QueuedNotification,
  outcome: DeliveryOutcome,
  now = Date.now(),
): QueuedNotification {
  const attempts = item.attempts + 1;
  if (outcome.ok) {
    return {
      ...item,
      attempts,
      status: "delivered",
      lastError: null,
      deliveredAt: new Date(now).toISOString(),
    };
  }
  const exhausted = attempts >= item.maxAttempts;
  return {
    ...item,
    attempts,
    status: exhausted ? "failed" : "pending",
    lastError: outcome.error,
    nextAttemptAt: new Date(now + nextAttemptDelayMs(attempts)).toISOString(),
  };
}

export function isDue(item: QueuedNotification, now = Date.now()): boolean {
  return item.status === "pending" && new Date(item.nextAttemptAt).getTime() <= now;
}
