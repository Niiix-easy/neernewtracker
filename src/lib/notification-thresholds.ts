/**
 * Regras puras de alerta por limite (threshold) da fila interna de
 * notificações e montagem da trilha de execução por correlation_id.
 *
 * Sem I/O para permitir testes determinísticos.
 */

export const ADMIN_QUEUE_ROUTE = "/admin/notification-queue";
export const QUEUE_THRESHOLD_KIND = "notification_queue_threshold";

export type QueueThresholds = {
  pendingThreshold: number;
  failedThreshold: number;
  cooldownMinutes: number;
  enabled: boolean;
  /** Falhas persistentes do mesmo tipo de erro + correlação na janela. */
  errorTypeThreshold: number;
  /** Janela considerada para agrupar falhas por tipo de erro (minutos). */
  errorWindowMinutes: number;
};

export const DEFAULT_THRESHOLDS: QueueThresholds = {
  pendingThreshold: 50,
  failedThreshold: 10,
  cooldownMinutes: 60,
  enabled: true,
  errorTypeThreshold: 5,
  errorWindowMinutes: 60,
};


export type QueueSnapshot = { pending: number; failed: number };

export type ThresholdBreach = {
  metric: "pending" | "failed";
  observed: number;
  threshold: number;
};

/** Link direto para o painel admin já com os filtros aplicados. */
export function buildAdminDeepLink(input: {
  metric: "pending" | "failed";
  from?: string | null;
  correlationId?: string | null;
}): string {
  const params = new URLSearchParams();
  params.set("status", input.metric === "failed" ? "failed" : "pending");
  if (input.from) params.set("from", input.from);
  if (input.correlationId) params.set("correlationId", input.correlationId);
  return `${ADMIN_QUEUE_ROUTE}?${params.toString()}`;
}

/** Correlation id determinístico por métrica + janela de cooldown. */
export function buildThresholdCorrelationId(
  metric: "pending" | "failed",
  now: number,
  cooldownMinutes: number,
): string {
  const bucket = Math.floor(now / Math.max(1, cooldownMinutes) / 60_000);
  return `qthr-${metric}-${bucket}`;
}

/**
 * Decide quais limites foram estourados, respeitando o cooldown por métrica.
 *
 * @param lastAlertAt último alerta emitido por métrica (ISO), se houver
 */
export function evaluateQueueThresholds(
  snapshot: QueueSnapshot,
  thresholds: QueueThresholds,
  lastAlertAt: Partial<Record<"pending" | "failed", string | null>> = {},
  now = Date.now(),
): ThresholdBreach[] {
  if (!thresholds.enabled) return [];
  const cooldownMs = Math.max(1, thresholds.cooldownMinutes) * 60_000;
  const out: ThresholdBreach[] = [];

  const check = (metric: "pending" | "failed", observed: number, threshold: number) => {
    if (threshold <= 0 || observed < threshold) return;
    const last = lastAlertAt[metric];
    if (last) {
      const t = new Date(last).getTime();
      if (Number.isFinite(t) && now - t < cooldownMs) return;
    }
    out.push({ metric, observed, threshold });
  };

  check("pending", snapshot.pending, thresholds.pendingThreshold);
  check("failed", snapshot.failed, thresholds.failedThreshold);
  return out;
}

/** Notificação interna (in-app) de limite atingido, com link para o Admin. */
export function buildThresholdMessage(input: {
  breach: ThresholdBreach;
  detectedAt: string;
  cooldownMinutes: number;
  since?: string | null;
}): {
  kind: string;
  subject: string;
  body: string;
  correlationId: string;
  deepLink: string;
  payload: Record<string, unknown>;
} {
  const label = input.breach.metric === "failed" ? "com erro" : "pendentes";
  const now = new Date(input.detectedAt).getTime();
  const correlationId = buildThresholdCorrelationId(
    input.breach.metric,
    Number.isFinite(now) ? now : Date.now(),
    input.cooldownMinutes,
  );
  const deepLink = buildAdminDeepLink({
    metric: input.breach.metric,
    from: input.since ?? null,
  });
  const subject = `Fila de notificações: ${input.breach.observed} itens ${label} (limite ${input.breach.threshold})`;
  const body = [
    `A fila interna atingiu ${input.breach.observed} itens ${label}, acima do limite configurado de ${input.breach.threshold}.`,
    "",
    `Detectado em: ${input.detectedAt}`,
    `Correlation ID: ${correlationId}`,
    "",
    `Abra o painel com os filtros já aplicados: ${deepLink}`,
  ].join("\n");

  return {
    kind: QUEUE_THRESHOLD_KIND,
    subject,
    body,
    correlationId,
    deepLink,
    payload: {
      metric: input.breach.metric,
      observed: input.breach.observed,
      threshold: input.breach.threshold,
      detected_at: input.detectedAt,
      deep_link: deepLink,
      channel: "in_app",
    },
  };
}

/* ------------------------------------------------------------------ */
/* Trilha de execução                                                  */
/* ------------------------------------------------------------------ */

export type AttemptEntry = {
  id: string;
  queueItemId: string | null;
  correlationId: string;
  kind: string | null;
  attemptNo: number;
  outcome: string;
  statusAfter: string | null;
  backoffMs: number | null;
  nextAttemptAt: string | null;
  error: string | null;
  source: string;
  createdAt: string;
};

/** Formata o backoff aplicado em texto curto (ex.: "2m 30s"). */
export function formatBackoff(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return "—";
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`;
}

/** Resumo da trilha: tentativas, falhas, backoff acumulado e último erro. */
export function summarizeTrail(entries: AttemptEntry[]): {
  attempts: number;
  failures: number;
  delivered: number;
  totalBackoffMs: number;
  firstAt: string | null;
  lastAt: string | null;
  lastError: string | null;
} {
  const sorted = [...entries].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
  let failures = 0;
  let delivered = 0;
  let totalBackoffMs = 0;
  let lastError: string | null = null;
  for (const e of sorted) {
    if (e.outcome === "delivered") delivered += 1;
    else if (e.outcome === "error" || e.outcome === "failed") {
      failures += 1;
      if (e.error) lastError = e.error;
    }
    totalBackoffMs += e.backoffMs ?? 0;
  }
  return {
    attempts: sorted.length,
    failures,
    delivered,
    totalBackoffMs,
    firstAt: sorted[0]?.createdAt ?? null,
    lastAt: sorted[sorted.length - 1]?.createdAt ?? null,
    lastError,
  };
}

/** Consolida o resultado de um reprocessamento em lote. */
export type BatchOutcome = {
  correlationId: string;
  requeued: number;
  exhausted: number;
  total: number;
  rateLimited: boolean;
  replayed: boolean;
  message: string;
};

export function summarizeBatch(results: BatchOutcome[]) {
  return {
    correlations: results.length,
    requeued: results.reduce((a, r) => a + r.requeued, 0),
    exhausted: results.reduce((a, r) => a + r.exhausted, 0),
    rateLimited: results.filter((r) => r.rateLimited).length,
    replayed: results.filter((r) => r.replayed).length,
  };
}
