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

/* ------------------------------------------------------------------ */
/* Falhas persistentes por tipo de erro + correlação                   */
/* ------------------------------------------------------------------ */

export const ERROR_TYPE_ALERT_KIND = "notification_error_type_threshold";

export type ErrorTypeFailure = {
  correlationId: string;
  errorType: string;
  error: string | null;
  createdAt: string;
};

export type ErrorTypeBreach = {
  correlationId: string;
  errorType: string;
  count: number;
  threshold: number;
  firstAt: string;
  lastAt: string;
  lastError: string | null;
};

/** Correlation id determinístico do alerta (evita duplicatas na janela). */
export function buildErrorTypeAlertCorrelationId(
  correlationId: string,
  errorType: string,
  now: number,
  cooldownMinutes: number,
): string {
  const bucket = Math.floor(now / Math.max(1, cooldownMinutes) / 60_000);
  return `qerr-${errorType}-${correlationId}-${bucket}`;
}

/**
 * Agrupa falhas por (correlation_id, tipo de erro) e devolve os grupos que
 * ultrapassaram o limite configurado dentro da janela.
 */
export function evaluateErrorTypeBreaches(
  failures: ErrorTypeFailure[],
  thresholds: Pick<QueueThresholds, "enabled" | "errorTypeThreshold">,
): ErrorTypeBreach[] {
  if (!thresholds.enabled || thresholds.errorTypeThreshold <= 0) return [];
  const groups = new Map<string, ErrorTypeBreach>();
  for (const f of failures) {
    if (f.errorType === "none") continue;
    const key = `${f.correlationId}::${f.errorType}`;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, {
        correlationId: f.correlationId,
        errorType: f.errorType,
        count: 1,
        threshold: thresholds.errorTypeThreshold,
        firstAt: f.createdAt,
        lastAt: f.createdAt,
        lastError: f.error,
      });
      continue;
    }
    g.count += 1;
    if (f.createdAt < g.firstAt) g.firstAt = f.createdAt;
    if (f.createdAt >= g.lastAt) {
      g.lastAt = f.createdAt;
      g.lastError = f.error ?? g.lastError;
    }
  }
  return [...groups.values()]
    .filter((g) => g.count >= thresholds.errorTypeThreshold)
    .sort((a, b) => b.count - a.count);
}

/** Mensagem interna do alerta, com correlação e contagem explícitas. */
export function buildErrorTypeAlertMessage(input: {
  breach: ErrorTypeBreach;
  detectedAt: string;
  cooldownMinutes: number;
  windowMinutes: number;
}): {
  kind: string;
  subject: string;
  body: string;
  correlationId: string;
  deepLink: string;
  payload: Record<string, unknown>;
} {
  const { breach } = input;
  const now = new Date(input.detectedAt).getTime();
  const correlationId = buildErrorTypeAlertCorrelationId(
    breach.correlationId,
    breach.errorType,
    Number.isFinite(now) ? now : Date.now(),
    input.cooldownMinutes,
  );
  const deepLink = `${ADMIN_QUEUE_ROUTE}?status=failed&correlationId=${encodeURIComponent(
    breach.correlationId,
  )}&errorType=${encodeURIComponent(breach.errorType)}`;
  const subject = `Falhas persistentes (${breach.errorType}): ${breach.count} em ${breach.correlationId}`;
  const body = [
    `Foram registradas ${breach.count} falhas do tipo "${breach.errorType}" na correlação ${breach.correlationId} ` +
      `nos últimos ${input.windowMinutes} minutos (limite: ${breach.threshold}).`,
    "",
    `Primeira falha: ${breach.firstAt}`,
    `Última falha: ${breach.lastAt}`,
    `Último erro: ${breach.lastError ?? "—"}`,
    "",
    `Abra a trilha filtrada: ${deepLink}`,
  ].join("\n");

  return {
    kind: ERROR_TYPE_ALERT_KIND,
    subject,
    body,
    correlationId,
    deepLink,
    payload: {
      metric: "error_type",
      error_type: breach.errorType,
      target_correlation_id: breach.correlationId,
      observed: breach.count,
      threshold: breach.threshold,
      window_minutes: input.windowMinutes,
      detected_at: input.detectedAt,
      deep_link: deepLink,
      channel: "in_app",
    },
  };
}
