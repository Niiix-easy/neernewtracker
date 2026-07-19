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

import { loadSnapshot, saveSnapshotDebounced, isFileMode } from "@/lib/webhook-store-persist";

/** Persiste estado em arquivo JSON quando WEBHOOK_STORE_FILE está definido.
 *  Debounced — não bloqueia caminho quente. Idempotente. */
function persist() {
  if (!isFileMode()) return;
  saveSnapshotDebounced(() => ({
    processedKeys: Array.from(processedKeys.entries()),
    failed: failed as unknown[],
    buckets: Array.from(buckets.entries()),
    attempts: attempts as unknown[],
    attemptViews: attemptViews as unknown[],
  }));
}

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
  persist();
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
  persist();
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
  if (idx >= 0) { failed.splice(idx, 1); persist(); }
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
  persist();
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
  actorVia?: "bearer" | "shared" | "mock" | "admin_replay";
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

/** Estado do job de retenção (última execução, quantidade removida). */
export type RetentionState = {
  retentionMs: number;
  lastRunAt: string | null;
  lastRemoved: number;
  totalRuns: number;
  totalRemoved: number;
  nextScheduledAt: string | null;
};

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const retentionState: RetentionState = {
  retentionMs: REPROCESS_RETENTION_MS,
  lastRunAt: null,
  lastRemoved: 0,
  totalRuns: 0,
  totalRemoved: 0,
  nextScheduledAt: null,
};

export function getRetentionState(): RetentionState {
  return { ...retentionState };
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
  retentionState.lastRunAt = new Date(now).toISOString();
  retentionState.lastRemoved = removed;
  retentionState.totalRuns += 1;
  retentionState.totalRemoved += removed;
  retentionState.nextScheduledAt = new Date(now + CLEANUP_INTERVAL_MS).toISOString();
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
  persist();
  return rec;
}

export function listReprocessAttempts(): ReprocessAttempt[] {
  return [...attempts];
}

export function getAttemptByCorrelationId(correlationId: string): ReprocessAttempt | undefined {
  return attempts.find((a) => a.correlationId === correlationId);
}

// ---------- Query com filtros/ordenação/paginação server-side ----------

export type AttemptSortKey = "at" | "provider" | "actor" | "status" | "correlationId";
export type SortDir = "asc" | "desc";

export type AttemptQuery = {
  provider?: string;
  status?: ReprocessStatus;
  actor?: string;
  /** Busca global — casa contra correlationId, provider, idempotencyKey, failedId. */
  q?: string;
  from?: string;
  to?: string;
  sortBy?: AttemptSortKey;
  sortDir?: SortDir;
  page?: number;
  pageSize?: number;
};

export type AttemptQueryResult = {
  items: ReprocessAttempt[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

function actorOf(a: ReprocessAttempt): string {
  return (a.actorEmail ?? a.actorSubject ?? "").toLowerCase();
}

export function queryReprocessAttempts(q: AttemptQuery = {}): AttemptQueryResult {
  const {
    provider,
    status,
    actor,
    q: globalQ,
    from,
    to,
    sortBy = "at",
    sortDir = "desc",
    page = 1,
    pageSize = 10,
  } = q;
  const fromMs = from ? new Date(from).getTime() : null;
  const toMs = to ? new Date(to).getTime() : null;
  const actorQ = actor?.trim().toLowerCase() ?? "";
  const gq = globalQ?.trim().toLowerCase() ?? "";

  let items = attempts.filter((a) => {
    if (provider && a.provider !== provider) return false;
    if (status && a.status !== status) return false;
    if (actorQ) {
      const hay = `${a.actorEmail ?? ""} ${a.actorSubject ?? ""}`.toLowerCase();
      if (!hay.includes(actorQ)) return false;
    }
    if (gq) {
      const hay = `${a.correlationId} ${a.provider} ${a.idempotencyKey} ${a.failedId}`.toLowerCase();
      if (!hay.includes(gq)) return false;
    }
    const ts = new Date(a.at).getTime();
    if (fromMs !== null && ts < fromMs) return false;
    if (toMs !== null && ts > toMs) return false;
    return true;
  });

  const dir = sortDir === "asc" ? 1 : -1;
  items = items.slice().sort((a, b) => {
    let av: string | number;
    let bv: string | number;
    switch (sortBy) {
      case "provider": av = a.provider; bv = b.provider; break;
      case "actor": av = actorOf(a); bv = actorOf(b); break;
      case "status": av = a.status; bv = b.status; break;
      case "correlationId": av = a.correlationId; bv = b.correlationId; break;
      default: av = a.at; bv = b.at;
    }
    if (av < bv) return -1 * dir;
    if (av > bv) return 1 * dir;
    return 0;
  });

  const total = items.length;
  const size = Math.max(1, Math.min(200, pageSize));
  const totalPages = Math.max(1, Math.ceil(total / size));
  const pg = Math.max(1, Math.min(page, totalPages));
  return {
    items: items.slice((pg - 1) * size, pg * size),
    total,
    page: pg,
    pageSize: size,
    totalPages,
  };
}

// ---------- Auditoria de visualizações via deep link ----------

export type AttemptViewSource = "deep_link" | "modal" | "admin_alert";

export type AttemptView = {
  id: string;
  correlationId: string;
  provider: string;
  at: string;
  actorSubject?: string;
  actorEmail?: string;
  userAgent?: string;
  source: AttemptViewSource;
};

const MAX_VIEWS = 500;
const attemptViews: AttemptView[] = [];

export function recordAttemptView(entry: Omit<AttemptView, "id" | "at">): AttemptView {
  const rec: AttemptView = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    ...entry,
  };
  attemptViews.unshift(rec);
  if (attemptViews.length > MAX_VIEWS) attemptViews.length = MAX_VIEWS;
  persist();
  console.log(
    JSON.stringify({
      scope: "webhook_attempt_view",
      correlationId: rec.correlationId,
      provider: rec.provider,
      actor: rec.actorEmail ?? rec.actorSubject ?? null,
      userAgent: rec.userAgent ?? null,
      source: rec.source,
      at: rec.at,
    }),
  );
  return rec;
}

export function listAttemptViews(): AttemptView[] {
  return [...attemptViews];
}

export type ViewSortKey = "at" | "provider" | "correlationId";

export type ViewQuery = {
  provider?: string;
  source?: AttemptViewSource;
  from?: string;
  to?: string;
  q?: string;
  sortBy?: ViewSortKey;
  sortDir?: SortDir;
  page?: number;
  pageSize?: number;
};

export type ViewQueryResult = {
  items: AttemptView[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export function queryAttemptViews(q: ViewQuery = {}): ViewQueryResult {
  const { provider, source, from, to, q: globalQ, sortBy = "at", sortDir = "desc", page = 1, pageSize = 10 } = q;
  const fromMs = from ? new Date(from).getTime() : null;
  const toMs = to ? new Date(to).getTime() : null;
  const gq = globalQ?.trim().toLowerCase() ?? "";
  let items = attemptViews.filter((v) => {
    if (provider && v.provider !== provider) return false;
    if (source && v.source !== source) return false;
    if (gq) {
      const hay = `${v.correlationId} ${v.provider} ${v.actorEmail ?? ""} ${v.actorSubject ?? ""}`.toLowerCase();
      if (!hay.includes(gq)) return false;
    }
    const ts = new Date(v.at).getTime();
    if (fromMs !== null && ts < fromMs) return false;
    if (toMs !== null && ts > toMs) return false;
    return true;
  });

  const dir = sortDir === "asc" ? 1 : -1;
  items = items.slice().sort((a, b) => {
    const av = sortBy === "provider" ? a.provider : sortBy === "correlationId" ? a.correlationId : a.at;
    const bv = sortBy === "provider" ? b.provider : sortBy === "correlationId" ? b.correlationId : b.at;
    if (av < bv) return -1 * dir;
    if (av > bv) return 1 * dir;
    return 0;
  });
  const total = items.length;
  const size = Math.max(1, Math.min(200, pageSize));
  const totalPages = Math.max(1, Math.ceil(total / size));
  const pg = Math.max(1, Math.min(page, totalPages));
  return {
    items: items.slice((pg - 1) * size, pg * size),
    total,
    page: pg,
    pageSize: size,
    totalPages,
  };
}

// ---------- Config de alertas (limite / janela) ----------

export type AlertSettings = {
  providerFailureThreshold: number;
  correlationFailureThreshold: number;
  windowMs: number;
};

const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  providerFailureThreshold: 3,
  correlationFailureThreshold: 2,
  windowMs: 15 * 60 * 1000,
};

let alertSettings: AlertSettings = { ...DEFAULT_ALERT_SETTINGS };

export function getAlertSettings(): AlertSettings {
  return { ...alertSettings };
}

export function setAlertSettings(next: Partial<AlertSettings>): AlertSettings {
  alertSettings = {
    providerFailureThreshold: Math.max(1, Math.min(1000, next.providerFailureThreshold ?? alertSettings.providerFailureThreshold)),
    correlationFailureThreshold: Math.max(1, Math.min(1000, next.correlationFailureThreshold ?? alertSettings.correlationFailureThreshold)),
    windowMs: Math.max(60_000, Math.min(24 * 60 * 60_000, next.windowMs ?? alertSettings.windowMs)),
  };
  return { ...alertSettings };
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
      CLEANUP_INTERVAL_MS,
    );
    retentionState.nextScheduledAt = new Date(Date.now() + CLEANUP_INTERVAL_MS).toISOString();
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
  attemptViews.length = 0;
  retentionState.lastRunAt = null;
  retentionState.lastRemoved = 0;
  retentionState.totalRuns = 0;
  retentionState.totalRemoved = 0;
  retentionState.nextScheduledAt = null;
  alertSettings = { ...DEFAULT_ALERT_SETTINGS };
}

// ---------- Hidratação inicial a partir de snapshot em arquivo (modo demo) ----------
try {
  const snap = loadSnapshot();
  if (snap) {
    for (const [k, v] of snap.processedKeys) processedKeys.set(k, v);
    (failed as FailedRequest[]).push(...(snap.failed as FailedRequest[]));
    for (const [k, v] of snap.buckets) buckets.set(k, v);
    (attempts as ReprocessAttempt[]).push(...(snap.attempts as ReprocessAttempt[]));
    (attemptViews as AttemptView[]).push(...(snap.attemptViews as AttemptView[]));
    console.log(`[webhook-store] hydrated from file: ${processedKeys.size} keys, ${failed.length} failed, ${attempts.length} attempts`);
  }
} catch (e) {
  console.warn("[webhook-store] hydration failed:", (e as Error).message);
}

