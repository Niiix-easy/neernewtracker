/**
 * MÓDULO INDEPENDENTE — Reenvio automático (backoff exponencial + limite de
 * tentativas) das entregas de notificação de segurança (Slack/webhook/interno),
 * agrupadas por correlation id. Puro: sem I/O.
 */
import { groupDeliveries, normalizeStatus, type DeliveryRow } from "./security-notify-deliveries";

export const NOTIFY_RETRY = {
  maxAttempts: 5,
  baseDelayMs: 30_000,
  maxDelayMs: 30 * 60_000,
  factor: 2,
} as const;

export type NotifyRetryConfig = {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  factor: number;
};

/** Atraso determinístico (sem jitter) da próxima tentativa. */
export function retryDelayMs(attempt: number, cfg: NotifyRetryConfig = NOTIFY_RETRY): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(cfg.baseDelayMs * cfg.factor ** (n - 1), cfg.maxDelayMs);
}

/** Momento em que a tentativa `attempt` fica elegível para reenvio. */
export function nextAttemptAt(lastAt: string, attempt: number, cfg: NotifyRetryConfig = NOTIFY_RETRY): string {
  const t = Date.parse(lastAt);
  const base = Number.isFinite(t) ? t : Date.now();
  return new Date(base + retryDelayMs(attempt, cfg)).toISOString();
}

export type RetryCandidate = {
  id: string;
  correlation_id: string;
  channel: string;
  kind: string;
  attempt: number;
  nextAttempt: number;
  lastAt: string;
  dueAt: string;
  due: boolean;
  exhausted: boolean;
  reason: "due" | "waiting" | "exhausted";
};

/**
 * Seleciona, por correlation id + canal, a última tentativa com falha e decide
 * se ela já pode ser reenviada, ainda está no backoff ou esgotou o limite.
 */
export function planAutoRetries(
  rows: DeliveryRow[],
  now: Date | string = new Date(),
  cfg: NotifyRetryConfig = NOTIFY_RETRY,
): RetryCandidate[] {
  const nowMs = typeof now === "string" ? Date.parse(now) : now.getTime();
  const out: RetryCandidate[] = [];

  for (const group of groupDeliveries(rows)) {
    for (const row of group.retryable) {
      if (normalizeStatus(row.status) === "sent") continue;
      const attempt = Math.max(1, Number(row.attempt) || 1);
      const maxAttemptForChannel = group.rows
        .filter((r) => r.channel === row.channel)
        .reduce((m, r) => Math.max(m, Number(r.attempt) || 1), attempt);
      const exhausted = maxAttemptForChannel >= cfg.maxAttempts;
      const dueAt = nextAttemptAt(row.created_at, maxAttemptForChannel, cfg);
      const due = !exhausted && Date.parse(dueAt) <= nowMs;
      out.push({
        id: row.id,
        correlation_id: group.correlation_id,
        channel: row.channel,
        kind: row.kind,
        attempt: maxAttemptForChannel,
        nextAttempt: maxAttemptForChannel + 1,
        lastAt: row.created_at,
        dueAt,
        due,
        exhausted,
        reason: exhausted ? "exhausted" : due ? "due" : "waiting",
      });
    }
  }

  return out.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

export function summarizeRetryPlan(plan: RetryCandidate[]) {
  return {
    total: plan.length,
    due: plan.filter((p) => p.due).length,
    waiting: plan.filter((p) => p.reason === "waiting").length,
    exhausted: plan.filter((p) => p.exhausted).length,
    correlations: Array.from(new Set(plan.map((p) => p.correlation_id))).sort(),
  };
}

export function describeCandidate(c: RetryCandidate): string {
  if (c.exhausted) return `${c.channel}: limite de ${NOTIFY_RETRY.maxAttempts} tentativas atingido (dead-letter).`;
  if (c.due) return `${c.channel}: pronto para a tentativa ${c.nextAttempt}.`;
  return `${c.channel}: aguardando backoff até ${c.dueAt}.`;
}
