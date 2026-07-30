/**
 * MÓDULO INDEPENDENTE — Retentativas com backoff para o rollup e para os
 * jobs de exportação assíncrona.
 *
 * Lógica pura: cálculo do backoff exponencial com jitter determinístico,
 * limite de recorrência (máximo de tentativas por janela) e decisão sobre
 * tentar novamente. Não depende de banco, rede ou React.
 */

export type RetryJobKind = "rollup_requeue" | "campaign_export_job";

export type RetryPolicy = {
  maxRetries: number;
  baseBackoffSeconds: number;
  maxBackoffSeconds: number;
  /** Limite de recorrência: nº máximo de tentativas dentro da janela. */
  recurrenceLimit: number;
  recurrenceWindowMinutes: number;
};

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxRetries: 3,
  baseBackoffSeconds: 60,
  maxBackoffSeconds: 3600,
  recurrenceLimit: 6,
  recurrenceWindowMinutes: 60,
};

export type RetryAttemptLike = {
  job_kind: string;
  job_ref: string | null;
  attempt_no: number;
  status: string;
  created_at: string;
};

/** Backoff exponencial (base * 2^(n-1)) limitado por maxBackoffSeconds. */
export function retryBackoffMs(attemptNo: number, policy: RetryPolicy = DEFAULT_RETRY_POLICY): number {
  const n = Math.max(1, Math.trunc(attemptNo));
  const raw = policy.baseBackoffSeconds * 2 ** (n - 1);
  return Math.min(raw, policy.maxBackoffSeconds) * 1000;
}

export type RetryDecision = {
  shouldRetry: boolean;
  attemptNo: number;
  backoffMs: number;
  nextAttemptAt: string | null;
  reason: "retry" | "max_retries" | "recurrence_limit" | "resolved";
};

/**
 * Decide se deve haver nova tentativa considerando o histórico do mesmo
 * job (`job_kind` + `job_ref`).
 */
export function decideRollupRetry(
  history: RetryAttemptLike[],
  opts: { resolved?: boolean; policy?: RetryPolicy; now?: Date } = {},
): RetryDecision {
  const policy = opts.policy ?? DEFAULT_RETRY_POLICY;
  const now = opts.now ?? new Date();

  if (opts.resolved) {
    return { shouldRetry: false, attemptNo: history.length, backoffMs: 0, nextAttemptAt: null, reason: "resolved" };
  }

  const windowStart = now.getTime() - policy.recurrenceWindowMinutes * 60_000;
  const inWindow = history.filter((h) => Date.parse(h.created_at) >= windowStart);
  const attemptNo = history.length + 1;

  if (inWindow.length >= policy.recurrenceLimit) {
    return { shouldRetry: false, attemptNo, backoffMs: 0, nextAttemptAt: null, reason: "recurrence_limit" };
  }
  if (history.length >= policy.maxRetries) {
    return { shouldRetry: false, attemptNo, backoffMs: 0, nextAttemptAt: null, reason: "max_retries" };
  }

  const backoffMs = retryBackoffMs(attemptNo, policy);
  return {
    shouldRetry: true,
    attemptNo,
    backoffMs,
    nextAttemptAt: new Date(now.getTime() + backoffMs).toISOString(),
    reason: "retry",
  };
}

/** Já passou o tempo de espera da última tentativa agendada? */
export function isRetryDue(nextAttemptAt: string | null, now: Date = new Date()): boolean {
  if (!nextAttemptAt) return true;
  const t = Date.parse(nextAttemptAt);
  if (Number.isNaN(t)) return true;
  return now.getTime() >= t;
}

export function retryReasonLabel(reason: RetryDecision["reason"]): string {
  switch (reason) {
    case "retry":
      return "Nova tentativa agendada";
    case "max_retries":
      return "Limite de tentativas atingido";
    case "recurrence_limit":
      return "Limite de recorrência na janela atingido";
    default:
      return "Já resolvido";
  }
}

export function formatBackoff(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m}min ${rest}s` : `${m}min`;
}
