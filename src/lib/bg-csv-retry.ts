// Retentativa com backoff exponencial por ETAPA do feed de exports em background.
//
// Objetivo: reduzir falhas intermitentes (rede lenta, 429, hiccup do PostgREST)
// nas etapas "scanning" (varrendo cursor), "assembling" (montando CSV) e
// "finalizing" (assinando/gravando arquivo). Cada tentativa é contada e o
// resultado (sucesso ou falha final) é registrado no `stepsLog` do job com
// `attempts`, `durationMs` e `lastError`.
//
// Escopo: SPA/browser. Não usa timers server-side, não persiste state global —
// só grava no job via `appendBgCsvStep`. Idempotente por natureza pois cada
// tentativa é apenas uma execução da função passada.

import { appendBgCsvStep, type BgCsvStep } from "./bg-csv-history";
import { getBackoffPolicy } from "./bg-csv-backoff-config";

export type BackoffOpts = {
  /** Nº máximo de tentativas (incluindo a primeira). Default: policy por etapa. */
  maxAttempts?: number;
  /** Delay inicial em ms. Default: policy por etapa. */
  baseDelayMs?: number;
  /** Delay máximo em ms (teto exponencial). Default: policy por etapa. */
  maxDelayMs?: number;
  /** Multiplicador do backoff. Default: policy por etapa. */
  factor?: number;
  /** Jitter aleatório em ms (0..jitterMs). Default: policy por etapa. */
  jitterMs?: number;
  /**
   * Decide se um erro é retentável. Default: qualquer Error é retentável.
   * Retorne `false` para erros terminais (por ex. permissão negada 403).
   */
  isRetryable?: (err: unknown) => boolean;
};

export type BackoffResult<T> = {
  value: T;
  attempts: number;
  durationMs: number;
  lastError: string | null;
};

/** Sleep cancelável simples. */
function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Executa `fn` com retentativas em backoff exponencial + jitter.
 * A política default é lida por ETAPA (`step.code`) a partir de
 * `bg-csv-backoff-config`, permitindo ao usuário customizar por etapa
 * sem alterar o call site. Opções explícitas em `opts` continuam vencendo.
 *
 * Grava um passo no `stepsLog` do job com `attempts`, `durationMs` e
 * `lastError` (se houve falhas antes do sucesso).
 */
export async function runStepWithBackoff<T>(
  jobId: string,
  step: Omit<BgCsvStep, "at" | "attempts" | "durationMs" | "lastError">,
  fn: () => Promise<T>,
  opts: BackoffOpts = {},
): Promise<BackoffResult<T>> {
  const policy = getBackoffPolicy(step.code);
  const {
    maxAttempts = policy.maxAttempts,
    baseDelayMs = policy.baseDelayMs,
    maxDelayMs = policy.maxDelayMs,
    factor = policy.factor,
    jitterMs = policy.jitterMs,
    isRetryable = () => true,
  } = opts;

  const t0 = Date.now();
  let attempts = 0;
  let lastError: string | null = null;

  while (attempts < maxAttempts) {
    attempts++;
    try {
      const value = await fn();
      const durationMs = Date.now() - t0;
      await appendBgCsvStep(jobId, {
        at: Date.now(),
        code: step.code,
        label: attempts > 1
          ? `${step.label} · ok em ${attempts} tentativa(s)`
          : step.label,
        page: step.page ?? null,
        rows: step.rows ?? null,
        attempts,
        durationMs,
        lastError,
      });
      return { value, attempts, durationMs, lastError };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      const retryable = isRetryable(err) && attempts < maxAttempts;
      if (!retryable) {
        await appendBgCsvStep(jobId, {
          at: Date.now(),
          code: step.code,
          label: `${step.label} · falhou após ${attempts} tentativa(s): ${lastError}`,
          page: step.page ?? null,
          rows: step.rows ?? null,
          attempts,
          durationMs: Date.now() - t0,
          lastError,
        });
        throw err;
      }
      const delay = Math.min(maxDelayMs, baseDelayMs * Math.pow(factor, attempts - 1))
        + Math.floor(Math.random() * jitterMs);
      await appendBgCsvStep(jobId, {
        at: Date.now(),
        code: step.code,
        label: `${step.label} · tentativa ${attempts} falhou (${lastError}) · nova tentativa em ${delay}ms`,
        page: step.page ?? null,
        rows: step.rows ?? null,
        attempts,
        durationMs: Date.now() - t0,
        lastError,
      });
      await sleep(delay);
    }
  }
  // Caminho inalcançável, mas mantém o TS satisfeito.
  throw new Error(lastError ?? "runStepWithBackoff: max attempts reached");
}
