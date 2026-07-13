/**
 * Webhook runtime store — server-only.
 *
 * Guarda idempotência (chaves já processadas) e um buffer de logs
 * estruturados em memória do worker. Enquanto o Lovable Cloud não
 * estiver ativo, isso substitui as tabelas `webhook_events` e
 * `webhook_dead_letters`. Ao ativar, cada função vira uma escrita
 * via `supabaseAdmin`.
 *
 * Observação: workers são stateless — os dados somem quando o worker
 * é reciclado. É esperado no modo mock.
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
};

const MAX_LOGS = 200;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

const logs: WebhookLog[] = [];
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
  // Log estruturado para observabilidade do worker.
  const line = JSON.stringify({
    scope: "webhook",
    provider: log.provider,
    event: log.event,
    level: log.level,
    status: log.status,
    durationMs: log.durationMs,
    idempotencyKey: log.idempotencyKey,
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
