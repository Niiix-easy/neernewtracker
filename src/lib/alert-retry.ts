/**
 * Política de retentativa e dead-letter para entrega de alertas
 * (Slack/Webhook e e-mail interno). Lógica pura e testável.
 */

export const ALERT_RETRY = {
  maxAttempts: 4,
  baseDelayMs: 1000,
  maxDelayMs: 60_000,
  jitterRatio: 0.2,
} as const;

export type AlertRetryConfig = {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterRatio: number;
};

export type AlertChannel = "webhook" | "email";

/** Backoff exponencial com teto e jitter determinístico opcional. */
export function alertBackoffMs(
  attempt: number,
  rnd = Math.random,
  cfg: AlertRetryConfig = ALERT_RETRY,
): number {
  const exp = Math.min(cfg.baseDelayMs * 2 ** Math.max(0, attempt - 1), cfg.maxDelayMs);
  const jitter = exp * cfg.jitterRatio * (rnd() * 2 - 1);
  return Math.max(0, Math.round(exp + jitter));
}

/** Erros que não adianta repetir (payload/credencial inválidos). */
export function isPermanentFailure(status: number | null, error?: string | null): boolean {
  if (status != null) {
    if (status === 408 || status === 429) return false;
    if (status >= 400 && status < 500) return true;
    return false;
  }
  if (error && /invalid_payload|no_service|channel_not_found|invalid_token/i.test(error)) {
    return true;
  }
  return false;
}

export type RetryDecision =
  | { action: "retry"; attempt: number; delayMs: number }
  | { action: "dead_letter"; reason: "exhausted" | "permanent" };

/** Decide o próximo passo após uma falha de entrega. */
export function decideRetry(
  attempt: number,
  status: number | null,
  error: string | null,
  rnd = Math.random,
  cfg: AlertRetryConfig = ALERT_RETRY,
): RetryDecision {
  if (isPermanentFailure(status, error)) return { action: "dead_letter", reason: "permanent" };
  if (attempt >= cfg.maxAttempts) return { action: "dead_letter", reason: "exhausted" };
  return { action: "retry", attempt: attempt + 1, delayMs: alertBackoffMs(attempt, rnd, cfg) };
}

export type ChannelAttemptRow = {
  channel: string;
  status: string;
  attempt_no: number;
  latency_ms: number | null;
  created_at: string;
};

export type ChannelMetrics = {
  channel: string;
  attempts: number;
  delivered: number;
  failed: number;
  deadLettered: number;
  successPct: number;
  avgAttemptsToDeliver: number;
  avgLatencyMs: number;
};

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

/** Métricas agregadas por canal de entrega. */
export function computeChannelMetrics(rows: ChannelAttemptRow[]): ChannelMetrics[] {
  const by = new Map<string, ChannelAttemptRow[]>();
  for (const r of rows) {
    const list = by.get(r.channel) ?? [];
    list.push(r);
    by.set(r.channel, list);
  }
  return [...by.entries()]
    .map(([channel, list]) => {
      const delivered = list.filter((r) => r.status === "delivered");
      const failed = list.filter((r) => r.status === "failed" || r.status === "retrying");
      const dead = list.filter((r) => r.status === "dead_letter");
      const latencies = delivered.map((r) => r.latency_ms ?? 0).filter((n) => n > 0);
      return {
        channel,
        attempts: list.length,
        delivered: delivered.length,
        failed: failed.length,
        deadLettered: dead.length,
        successPct: pct(delivered.length, list.length),
        avgAttemptsToDeliver: delivered.length
          ? Math.round((delivered.reduce((s, r) => s + r.attempt_no, 0) / delivered.length) * 10) / 10
          : 0,
        avgLatencyMs: latencies.length
          ? Math.round(latencies.reduce((s, n) => s + n, 0) / latencies.length)
          : 0,
      };
    })
    .sort((a, b) => b.attempts - a.attempts);
}
