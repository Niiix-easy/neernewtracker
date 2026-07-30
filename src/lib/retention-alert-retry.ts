/**
 * MÓDULO INDEPENDENTE — Retentativas com espera progressiva (backoff) para os
 * dispatchs de alerta (Slack/e-mail/interno) do retention-cleanup.
 *
 * Lógica pura (sem banco/rede/React): calcula backoff, decide se a tentativa
 * está madura, aplica o resultado ao item da fila e resume a fila por
 * correlation id para exibição no Admin.
 */

export const RETENTION_RETRY_BASE_MS = 30_000;
export const RETENTION_RETRY_MAX_MS = 30 * 60_000;
export const RETENTION_RETRY_MAX_ATTEMPTS = 5;

export type RetryStatus = "pending" | "sent" | "failed" | "exhausted" | "canceled";

export type RetryQueueItem = {
  id: string;
  correlation_id: string;
  group_key: string;
  channel: string;
  severity: string;
  subject: string;
  body: string;
  attempt_no: number;
  max_attempts: number;
  status: RetryStatus;
  next_attempt_at: string;
  backoff_ms: number;
  last_error: string | null;
  simulated: boolean;
  created_at: string;
  updated_at: string;
};

/** Backoff exponencial com teto e jitter determinístico opcional. */
export function retryBackoffMs(attemptNo: number, jitterRatio = 0): number {
  const n = Math.max(1, Math.trunc(attemptNo));
  const raw = RETENTION_RETRY_BASE_MS * 2 ** (n - 1);
  const capped = Math.min(raw, RETENTION_RETRY_MAX_MS);
  const jitter = Math.max(0, Math.min(0.5, jitterRatio));
  return Math.round(capped * (1 + jitter));
}

/** Sequência de esperas até o limite de tentativas (útil para UI/testes). */
export function retryScheduleMs(maxAttempts = RETENTION_RETRY_MAX_ATTEMPTS): number[] {
  return Array.from({ length: Math.max(1, maxAttempts) }, (_, i) => retryBackoffMs(i + 1));
}

export function isDue(item: Pick<RetryQueueItem, "status" | "next_attempt_at">, now: Date = new Date()): boolean {
  if (item.status !== "pending") return false;
  const at = Date.parse(item.next_attempt_at);
  if (!Number.isFinite(at)) return true;
  return at <= now.getTime();
}

export type AttemptOutcome = { ok: boolean; error?: string | null };

export type RetryPatch = {
  status: RetryStatus;
  attempt_no: number;
  backoff_ms: number;
  next_attempt_at: string;
  last_error: string | null;
};

/**
 * Aplica o resultado da tentativa: sucesso encerra; falha reagenda com backoff
 * até esgotar `max_attempts` (então vira `exhausted`).
 */
export function applyAttempt(
  item: Pick<RetryQueueItem, "attempt_no" | "max_attempts">,
  outcome: AttemptOutcome,
  now: Date = new Date(),
): RetryPatch {
  const attempt = Math.max(1, Math.trunc(item.attempt_no));
  const max = Math.max(1, Math.trunc(item.max_attempts || RETENTION_RETRY_MAX_ATTEMPTS));

  if (outcome.ok) {
    return {
      status: "sent",
      attempt_no: attempt,
      backoff_ms: 0,
      next_attempt_at: now.toISOString(),
      last_error: null,
    };
  }

  const error = (outcome.error ?? "falha desconhecida").slice(0, 400);
  if (attempt >= max) {
    return {
      status: "exhausted",
      attempt_no: attempt,
      backoff_ms: 0,
      next_attempt_at: now.toISOString(),
      last_error: error,
    };
  }
  const next = attempt + 1;
  const backoff = retryBackoffMs(next);
  return {
    status: "pending",
    attempt_no: next,
    backoff_ms: backoff,
    next_attempt_at: new Date(now.getTime() + backoff).toISOString(),
    last_error: error,
  };
}

export type RetryStats = {
  total: number;
  pending: number;
  due: number;
  sent: number;
  exhausted: number;
  canceled: number;
  failed: number;
  nextAttemptAt: string | null;
  correlationIds: number;
  successPct: number;
};

export function summarizeRetryQueue(items: RetryQueueItem[], now: Date = new Date()): RetryStats {
  const list = items ?? [];
  const by = (s: RetryStatus) => list.filter((i) => i.status === s).length;
  const pendingItems = list.filter((i) => i.status === "pending");
  const nextAt = pendingItems
    .map((i) => i.next_attempt_at)
    .filter((v) => Boolean(v))
    .sort()[0] ?? null;
  const finished = by("sent") + by("exhausted");
  return {
    total: list.length,
    pending: pendingItems.length,
    due: pendingItems.filter((i) => isDue(i, now)).length,
    sent: by("sent"),
    exhausted: by("exhausted"),
    canceled: by("canceled"),
    failed: by("failed"),
    nextAttemptAt: nextAt,
    correlationIds: new Set(list.map((i) => i.correlation_id)).size,
    successPct: finished ? Math.round((by("sent") / finished) * 1000) / 10 : 0,
  };
}

/** Agrupa por correlation id para a trilha exibida no Admin. */
export function groupByCorrelation(items: RetryQueueItem[]): Array<{
  correlationId: string;
  attempts: number;
  channels: string[];
  status: RetryStatus;
  lastError: string | null;
  nextAttemptAt: string | null;
}> {
  const map = new Map<string, RetryQueueItem[]>();
  for (const i of items ?? []) {
    map.set(i.correlation_id, [...(map.get(i.correlation_id) ?? []), i]);
  }
  return [...map.entries()].map(([correlationId, list]) => {
    const sorted = [...list].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    const latest = sorted[0];
    return {
      correlationId,
      attempts: list.reduce((a, i) => a + i.attempt_no, 0),
      channels: [...new Set(list.map((i) => i.channel))],
      status: latest.status,
      lastError: latest.last_error,
      nextAttemptAt: latest.status === "pending" ? latest.next_attempt_at : null,
    };
  });
}

export function retryStatusLabel(status: string): string {
  switch (status) {
    case "pending":
      return "Aguardando retentativa";
    case "sent":
      return "Entregue";
    case "failed":
      return "Falhou";
    case "exhausted":
      return "Tentativas esgotadas";
    case "canceled":
      return "Cancelado";
    default:
      return status;
  }
}
