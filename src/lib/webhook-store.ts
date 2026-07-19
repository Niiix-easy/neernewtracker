/**
 * Webhook runtime store — server-only.
 *
 * Guarda:
 *  - Idempotência (chaves já processadas, TTL 24h)
 *  - Buffer de logs estruturados em memória do worker
 *  - Buffer de payloads brutos das requisições falhas para reprocessamento
 *  - Contador sliding-window para rate limit por (provider, ip)
 *
 * Enquanto o Lovable Cloud não estiver ativo, isso substitui as tabelas
 * `webhook_events` e `webhook_dead_letters`. Workers são stateless — os
 * dados somem quando o worker é reciclado. É esperado no modo mock.
 */

export type WebhookLogLevel = "info" | "warn" | "error";

export type WebhookLog = {
  id: string;
  provider: string;
  event: string;
  level: WebhookLogLevel;
  message: string;
  idempotencyKey?: string;
  status: number;
  durationMs: number;
  receivedAt: string;
  /** Referência para o payload guardado em failed store (se houver). */
  failedId?: string;
};

export type FailedRequest = {
  id: string;
  provider: string;
  body: string;
  signature: string;
  timestamp: string;
  idempotencyKey: string;
  ip: string;
  reason: string;
  createdAt: string;
};

const MAX_LOGS = 200;
const MAX_FAILED = 100;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

const logs: WebhookLog[] = [];
const failed: FailedRequest[] = [];
const processedKeys = new Map<string, number>();

function purgeExpired() {
  const now = Date.now();
  for (const [key, expires] of processedKeys) {
    if (expires < now) processedKeys.delete(key);
  }
}

export function isDuplicate(key: string): boolean {
  purgeExpired();
  return processedKeys.has(key);
}

export function markProcessed(key: string) {
  processedKeys.set(key, Date.now() + IDEMPOTENCY_TTL_MS);
}

export function appendLog(entry: Omit<WebhookLog, "id" | "receivedAt">): WebhookLog {
  const log: WebhookLog = {
    id: crypto.randomUUID(),
    receivedAt: new Date().toISOString(),
    ...entry,
  };
  logs.unshift(log);
  if (logs.length > MAX_LOGS) logs.length = MAX_LOGS;
  const line = JSON.stringify({
    scope: "webhook",
    provider: log.provider,
    event: log.event,
    level: log.level,
    status: log.status,
    durationMs: log.durationMs,
    idempotencyKey: log.idempotencyKey,
    failedId: log.failedId,
    message: log.message,
    at: log.receivedAt,
  });
  if (log.level === "error") console.error(line);
  else if (log.level === "warn") console.warn(line);
  else console.log(line);
  return log;
}

export function listLogs(): WebhookLog[] {
  return [...logs];
}

// ---------- Falhas guardadas para reprocessamento ----------

export function saveFailed(entry: Omit<FailedRequest, "id" | "createdAt">): FailedRequest {
  const rec: FailedRequest = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    ...entry,
  };
  failed.unshift(rec);
  if (failed.length > MAX_FAILED) failed.length = MAX_FAILED;
  return rec;
}

export function getFailed(id: string): FailedRequest | undefined {
  return failed.find((f) => f.id === id);
}

export function listFailed(): FailedRequest[] {
  return [...failed];
}

export function removeFailed(id: string) {
  const idx = failed.findIndex((f) => f.id === id);
  if (idx >= 0) failed.splice(idx, 1);
}

// ---------- Rate limit sliding-window por (provider, ip) ----------

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 60; // 60 req/min por IP por provedor
const buckets = new Map<string, number[]>();

export type RateResult = { allowed: boolean; remaining: number; resetInMs: number };

export function checkRate(provider: string, ip: string): RateResult {
  const key = `${provider}:${ip}`;
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (arr.length >= RATE_MAX) {
    const oldest = arr[0]!;
    return { allowed: false, remaining: 0, resetInMs: RATE_WINDOW_MS - (now - oldest) };
  }
  arr.push(now);
  buckets.set(key, arr);
  return { allowed: true, remaining: RATE_MAX - arr.length, resetInMs: RATE_WINDOW_MS };
}

// ---------- Tentativas de reprocessamento admin ----------

export type ReprocessStatus = "success" | "duplicated" | "failed";

export type ReprocessAttempt = {
  id: string;
  /** Identificador de correlação legível — atravessa logs, UI e exports.
   *  Diferente de `id` (UUID interno) para facilitar buscas cross-system. */
  correlationId: string;
  provider: string;
  failedId: string;
  idempotencyKey: string;
  status: ReprocessStatus;
  httpStatus: number;
  error?: string;
  durationMs: number;
  at: string;
  /** Quem disparou o reprocessamento (subject vindo do guard admin
   *  ou do mock-auth quando via server function). Server-side. */
  actorSubject?: string;
  actorEmail?: string;
  actorVia?: "bearer" | "shared" | "mock";
};

const MAX_ATTEMPTS = 500;
/** Retenção padrão: 30 dias. Sem Cloud/DB, aplica-se ao buffer em memória.
 *  `pruneOldAttempts()` roda no append e é exposta para jobs agendados. */
export const REPROCESS_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const attempts: ReprocessAttempt[] = [];

function makeCorrelationId(provider: string): string {
  const rand = crypto.randomUUID().split("-")[0];
  const ts = Date.now().toString(36);
  return `rp_${provider}_${ts}_${rand}`;
}

export function pruneOldAttempts(now = Date.now()): number {
  const cutoff = now - REPROCESS_RETENTION_MS;
  let removed = 0;
  for (let i = attempts.length - 1; i >= 0; i--) {
    if (new Date(attempts[i]!.at).getTime() < cutoff) {
      attempts.splice(i, 1);
      removed++;
    }
  }
  return removed;
}

export function appendReprocessAttempt(
  entry: Omit<ReprocessAttempt, "id" | "at" | "correlationId"> & { correlationId?: string },
): ReprocessAttempt {
  pruneOldAttempts();
  const rec: ReprocessAttempt = {
    id: crypto.randomUUID(),
    correlationId: entry.correlationId ?? makeCorrelationId(entry.provider),
    at: new Date().toISOString(),
    ...entry,
  };
  attempts.unshift(rec);
  if (attempts.length > MAX_ATTEMPTS) attempts.length = MAX_ATTEMPTS;
  return rec;
}

export function listReprocessAttempts(): ReprocessAttempt[] {
  return [...attempts];
}

// Job agendado de limpeza — roda no worker de longa duração. Workers
// serverless são reciclados, então isso é best-effort; a poda no append
// garante que datasets grandes nunca ultrapassem o TTL.
declare global {
  // eslint-disable-next-line no-var
  var __reprocessCleanupTimer: ReturnType<typeof setInterval> | undefined;
}
if (typeof globalThis !== "undefined" && !globalThis.__reprocessCleanupTimer) {
  try {
    globalThis.__reprocessCleanupTimer = setInterval(
      () => pruneOldAttempts(),
      60 * 60 * 1000, // 1h
    );
  } catch {
    // ambientes que não suportam setInterval (edge) — pruneOnAppend cobre
  }
}

/** Reseta buckets — usado em testes. */
export function __resetStoreForTests() {
  logs.length = 0;
  failed.length = 0;
  processedKeys.clear();
  buckets.clear();
  attempts.length = 0;
}
