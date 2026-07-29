/**
 * Regras puras de rate limiting e idempotência para o reprocessamento da
 * fila interna de notificações.
 *
 * - Rate limit: no máximo `RETRY_MAX_PER_WINDOW` reprocessamentos por
 *   `correlation_id` dentro de uma janela de `RETRY_WINDOW_MS`.
 * - Idempotência: uma mesma `idempotency_key` sempre devolve o resultado
 *   já registrado, sem executar o reprocessamento novamente.
 *
 * Módulo sem I/O para permitir testes determinísticos.
 */

export const RETRY_WINDOW_MS = 60_000;
export const RETRY_MAX_PER_WINDOW = 1;

export type RetryClaim = {
  correlationId: string;
  idempotencyKey: string | null;
  windowStartedAt: string;
  attemptsInWindow: number;
  lastResult: Record<string, unknown>;
  lastRunAt: string;
};

export type RetryDecision =
  | { kind: "run"; windowStartedAt: string; attemptsInWindow: number }
  | { kind: "replay"; result: Record<string, unknown> }
  | { kind: "rate_limited"; retryAfterMs: number; attemptsInWindow: number };

/**
 * Decide o que fazer com um pedido de reprocessamento.
 *
 * @param claim registro atual do par (usuário, correlation_id), se existir
 * @param idempotencyKey chave enviada pelo cliente (opcional)
 */
export function decideRetry(
  claim: RetryClaim | null,
  idempotencyKey: string | null,
  now = Date.now(),
  windowMs = RETRY_WINDOW_MS,
  maxPerWindow = RETRY_MAX_PER_WINDOW,
): RetryDecision {
  const nowIso = new Date(now).toISOString();
  if (!claim) return { kind: "run", windowStartedAt: nowIso, attemptsInWindow: 1 };

  // Idempotência tem precedência: mesma chave ⇒ mesmo resultado.
  if (idempotencyKey && claim.idempotencyKey === idempotencyKey) {
    return { kind: "replay", result: claim.lastResult ?? {} };
  }

  const windowStart = new Date(claim.windowStartedAt).getTime();
  const elapsed = now - (Number.isFinite(windowStart) ? windowStart : 0);

  if (elapsed >= windowMs) {
    return { kind: "run", windowStartedAt: nowIso, attemptsInWindow: 1 };
  }

  if (claim.attemptsInWindow >= maxPerWindow) {
    return {
      kind: "rate_limited",
      retryAfterMs: Math.max(0, windowMs - elapsed),
      attemptsInWindow: claim.attemptsInWindow,
    };
  }

  return {
    kind: "run",
    windowStartedAt: claim.windowStartedAt,
    attemptsInWindow: claim.attemptsInWindow + 1,
  };
}

/** Mensagem amigável para o bloqueio por rate limit. */
export function describeRateLimit(retryAfterMs: number): string {
  const secs = Math.ceil(retryAfterMs / 1000);
  return `Reprocessamento já em andamento para este correlation_id. Tente novamente em ${secs}s.`;
}

export const RETRY_EXHAUSTED_KIND = "notification_retry_exhausted";

/** Correlation id determinístico da notificação de "tentativas esgotadas". */
export function buildExhaustedCorrelationId(correlationId: string): string {
  return `exh-${correlationId}`;
}

/** Notificação in-app avisando que um item esgotou as tentativas. */
export function buildExhaustedMessage(input: {
  correlationId: string;
  kind: string;
  attempts: number;
  maxAttempts: number;
  lastError?: string | null;
  detectedAt: string;
}): { kind: string; subject: string; body: string; correlationId: string; payload: Record<string, unknown> } {
  const subject = `Falha persistente na fila de notificações (${input.kind})`;
  const body = [
    `Um item da fila interna esgotou o limite de tentativas (${input.attempts}/${input.maxAttempts}).`,
    "",
    `Correlation ID: ${input.correlationId}`,
    `Tipo: ${input.kind}`,
    `Detectado em: ${input.detectedAt}`,
    `Último erro: ${input.lastError ?? "não informado"}`,
    "",
    "Abra Histórico de notificações para investigar e reprocessar manualmente.",
  ].join("\n");
  return {
    kind: RETRY_EXHAUSTED_KIND,
    subject,
    body,
    correlationId: buildExhaustedCorrelationId(input.correlationId),
    payload: {
      source_correlation_id: input.correlationId,
      source_kind: input.kind,
      attempts: input.attempts,
      max_attempts: input.maxAttempts,
      last_error: input.lastError ?? null,
      detected_at: input.detectedAt,
      channel: "in_app",
    },
  };
}
