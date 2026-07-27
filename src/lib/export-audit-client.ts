/**
 * Helper client-side para orquestrar exportações auditadas com:
 *   - rate limiting (backend via `check_export_rate_limit`),
 *   - trilha de auditoria (`export_audit_log`),
 *   - retry com backoff exponencial + jitter para falhas transitórias,
 *   - "snapshot no-cache": cada clique gera correlationId novo, garantindo
 *     que o conteúdo servido corresponda ao momento exato do clique.
 */
import {
  beginExportAudit,
  checkExportRateLimit,
  finishExportAudit,
} from "@/lib/export-audit.functions";
import { blockExport } from "@/lib/export-rate-limit-store";

export type ExportFormat = "csv" | "xlsx" | "json" | "pdf" | "zip" | "other";

export type RunAuditedExportOpts<T> = {
  format: ExportFormat;
  route?: string;
  scope?: string;
  filters?: Record<string, unknown>;
  /** Nº máximo de tentativas totais (default 3). */
  maxAttempts?: number;
  /** Delay inicial em ms (default 300). */
  baseDelayMs?: number;
  /** Delay máximo em ms (default 4000). */
  maxDelayMs?: number;
  /** Janela do rate limit em segundos (default 60). */
  rateWindowSeconds?: number;
  /** Máximo de tentativas na janela (default 10). */
  rateMaxAttempts?: number;
  /** Decide se erro é retentável (default: qualquer Error). */
  isRetryable?: (err: unknown) => boolean;
  /** Callback com o snapshot: recebe correlationId e devolve resultado (bytes/rowCount). */
  perform: (ctx: { correlationId: string; attempt: number }) => Promise<{
    bytes?: number;
    rowCount?: number;
  } | void>;
  /** Chamado quando rate limit bloqueia. */
  onRateLimited?: (info: {
    attempts: number;
    windowSeconds: number;
    maxAttempts: number;
    retryAfterSeconds: number;
  }) => void;
  /** Chamado com a última mensagem de erro observada durante backoff. */
  onRetry?: (info: { attempt: number; delayMs: number; error: string }) => void;
  /**
   * Correlation id pré-gerado pela UI, para exibir o mesmo identificador
   * durante a execução (progresso) e nos logs do backend.
   */
  correlationId?: string;
  /**
   * Linha do tempo detalhada do export (transições de estado). É lida ao
   * finalizar e gravada em `export_audit_log.timeline` para correlacionar
   * cada transição entre navegador e backend.
   */
  collectTimeline?: () => ExportTimelineEntry[];
};

export type ExportTimelineEntry = {
  at: number;
  kind: string;
  detail?: string;
  phase?: string;
  processed?: number;
  total?: number;
};

export type RunAuditedExportResult = {
  status: "success" | "error" | "rate_limited" | "canceled";
  attempts: number;
  auditId: string | null;
  correlationId: string;
  error?: string | null;
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function genCorrelationId(): string {
  // Sem dependência de UUID libs — combina tempo + random para unicidade suficiente.
  const now = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `exp_${now}_${rand}`;
}

/**
 * Executa `perform` sob rate limit + trilha de auditoria + retry com backoff.
 * Garante que apenas UMA execução bem-sucedida é registrada, mesmo com retries.
 */
export async function runAuditedExport<T>(
  opts: RunAuditedExportOpts<T>,
): Promise<RunAuditedExportResult> {
  const correlationId = opts.correlationId ?? genCorrelationId();
  const {
    format,
    route = typeof window !== "undefined" ? window.location.pathname : "",
    scope = null,
    filters = {},
    maxAttempts = 3,
    baseDelayMs = 300,
    maxDelayMs = 4000,
    rateWindowSeconds = 60,
    rateMaxAttempts = 10,
    isRetryable = () => true,
    perform,
    onRateLimited,
    onRetry,
    collectTimeline,
  } = opts;

  /** Linha do tempo enviada ao backend (limitada para não estourar o payload). */
  const timelineOf = (): ExportTimelineEntry[] | undefined => {
    try {
      const t = collectTimeline?.();
      return t && t.length > 0 ? t.slice(-500) : undefined;
    } catch {
      return undefined;
    }
  };

  // 1. Rate limit gate.
  try {
    const rl = await checkExportRateLimit({
      data: { format, windowSeconds: rateWindowSeconds, maxAttempts: rateMaxAttempts },
    });
    if (!rl.allowed) {
      blockExport({
        format,
        correlationId,
        retryAfterSeconds: rl.retryAfterSeconds ?? rateWindowSeconds,
      });
      // Trilha de auditoria: registra o bloqueio (fire-and-forget) para
      // permitir cruzar correlation_id em /admin/audit-sensitive.
      try {
        const { logSensitiveAction } = await import("@/lib/admin-audit");
        logSensitiveAction({
          action: "export_rate_limit_blocked",
          actorId: null,
          actorEmail: null,
          route: route || (typeof window !== "undefined" ? window.location.pathname : ""),
          target: format,
          details: `correlation=${correlationId} · retry_after=${rl.retryAfterSeconds ?? rateWindowSeconds}s · attempts=${rl.attempts}/${rl.maxAttempts}`,
        });
      } catch { /* noop */ }
      onRateLimited?.(rl);
      return { status: "rate_limited", attempts: 0, auditId: null, correlationId };
    }
  } catch {
    // Se o gate falhar, seguimos (fail-open) — melhor ainda exportar do que travar UX.
  }

  // 2. Abre linha de auditoria em "pending" (idempotente por correlation_id).
  let auditId: string | null = null;
  let alreadyDone = false;
  const startedAt = Date.now();
  try {
    const rec = await beginExportAudit({
      data: {
        format,
        route,
        scope: scope ?? null,
        filters: filters as Record<string, unknown>,
        correlationId,
        attempt: 1,
      },
    });
    auditId = rec.id;
    // Se o mesmo correlationId já finalizou, não gera arquivo de novo.
    if (rec.reused && (rec.status === "success" || rec.status === "canceled" || rec.status === "rate_limited")) {
      alreadyDone = true;
      return {
        status: rec.status as RunAuditedExportResult["status"],
        attempts: 0,
        auditId,
        correlationId,
      };
    }
  } catch {
    // Sem auditoria a exportação ainda pode ocorrer — apenas registra warning.
  }
  if (alreadyDone) return { status: "success", attempts: 0, auditId, correlationId };

  // 3. Retry com backoff exponencial.
  let attempts = 0;
  let lastError: string | null = null;
  let out: { bytes?: number; rowCount?: number } | void;
  while (attempts < maxAttempts) {
    attempts++;
    try {
      out = await perform({ correlationId, attempt: attempts });
      // Sucesso: fecha auditoria e retorna.
      if (auditId) {
        await finishExportAudit({
          data: {
            id: auditId,
            status: "success",
            bytes: out?.bytes ?? null,
            rowCount: out?.rowCount ?? null,
            latencyMs: Date.now() - startedAt,
            attempt: attempts,
            timeline: timelineOf(),
          },
        }).catch(() => undefined);
      }
      return { status: "success", attempts, auditId, correlationId };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      const retryable = isRetryable(err) && attempts < maxAttempts;
      if (!retryable) {
        if (auditId) {
          await finishExportAudit({
            data: {
              id: auditId,
              status: "error",
              errorMessage: lastError,
              latencyMs: Date.now() - startedAt,
              attempt: attempts,
              timeline: timelineOf(),
            },
          }).catch(() => undefined);
        }
        return { status: "error", attempts, auditId, correlationId, error: lastError };
      }
      const delayMs =
        Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempts - 1)) +
        Math.floor(Math.random() * 200);
      onRetry?.({ attempt: attempts, delayMs, error: lastError });
      await sleep(delayMs);
    }
  }
  // Inalcançável.
  return { status: "error", attempts, auditId, correlationId, error: lastError };
}
