// Persistência local de exports CSV em background.
// Usa IndexedDB para armazenar:
//   - meta:   metadados de cada job (id, startedAt, finishedAt, status, filtros, cursor, rows, sizeBytes)
//   - rows:   linhas acumuladas por job (para retomada exata)
//   - csv:    CSV final gerado (blob text) para re-download sem re-fetch
//
// Fallback: quando IndexedDB não estiver disponível, degrada silenciosamente
// e apenas mantém metadados em memória (histórico não persiste).

const DB_NAME = "nertracker-bg-csv";
const DB_VERSION = 1;
const STORE_META = "meta";
const STORE_ROWS = "rows";
const STORE_CSV = "csv";

export type BgCsvStatus = "queued" | "running" | "completed" | "canceled" | "failed";

export type BgCsvFilters = {
  integration?: string;
  incident?: string;
  user?: string;
  q?: string;
  from?: string;
  to?: string;
  scope?: "all" | "filter" | "selection";
};

export type BgCsvStep = {
  at: number;                    // epoch ms
  code: "scanning" | "assembling" | "finalizing" | "signing" | "notifying" | "custom";
  label: string;                 // texto exibido no feed
  page?: number | null;          // página atual, quando aplicável
  rows?: number | null;          // linhas acumuladas até aqui
  /** Nº de tentativas até obter sucesso nesta etapa (>=1). */
  attempts?: number | null;
  /** Duração total da etapa em ms (soma das tentativas). */
  durationMs?: number | null;
  /** Última mensagem de erro observada durante backoff (para diagnóstico). */
  lastError?: string | null;
};

export type BgCsvNotification = {
  at: number;                    // epoch ms da tentativa
  recipient: string | null;      // e-mail destino (ou null se indisponível)
  ok: boolean;
  error?: string | null;
  jobShareTtlSeconds?: number | null;
  /**
   * Índice (na lista `notifications`) da notificação FALHADA original que
   * originou este reenvio. `null` para a tentativa inicial.
   */
  sourceIdx?: number | null;
  /** Chave de idempotência para deduplicar reenvios rápidos/repetidos. */
  dedupeKey?: string | null;
  /**
   * Quando true, a tentativa foi PULADA por idempotência (não houve envio).
   * O motivo fica em `reason`.
   */
  skipped?: boolean;
  /** Motivo de sucesso/falha/skip — exibido no histórico. */
  reason?: string | null;
};

export type BgCsvJob = {
  id: string;
  startedAt: number;
  finishedAt: number | null;
  status: BgCsvStatus;
  filters: BgCsvFilters;
  cursor: unknown | null;
  rows: number;
  sizeBytes: number;
  filename: string;
  errorMessage?: string | null;
  /** Sinal cooperativo: quando true, o loop de exportação deve cancelar na próxima iteração. */
  cancelRequested?: boolean;
  /** Etapa/página onde a exportação falhou, para resumo/UX. */
  failedAtPage?: number | null;
  /** URL assinada (temporária) gerada ao compartilhar via Storage. */
  sharedUrl?: string | null;
  sharedUrlExpiresAt?: number | null;
  /** E-mail para notificação ao concluir (opt-in). */
  notifyEmail?: string | null;
  notifiedAt?: number | null;
  /** Feed de etapas para exibição de progresso em tempo real. */
  progressStep?: BgCsvStep["code"] | null;
  progressPct?: number | null;   // 0..100 (null quando desconhecido)
  progressLabel?: string | null;
  stepsLog?: BgCsvStep[];
  /** Auditoria de tentativas de envio por e-mail (uma entrada por tentativa). */
  notifications?: BgCsvNotification[];
  /** Fila: instante em que entrou na fila (status "queued"). */
  queuedAt?: number | null;
  /** Fila: posição inicial na fila ao ser enfileirado. */
  queuePosition?: number | null;
  /** Fila: tempo total (ms) que ficou aguardando slot antes de rodar. */
  queueWaitedMs?: number | null;
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE_ROWS)) db.createObjectStore(STORE_ROWS);
      if (!db.objectStoreNames.contains(STORE_CSV)) db.createObjectStore(STORE_CSV);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbPromise;
}

function tx<T = void>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return openDb().then((db) => {
    if (!db) return null;
    return new Promise<T | null>((resolve) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      const r = fn(s);
      r.onsuccess = () => resolve(r.result as T);
      r.onerror = () => resolve(null);
    });
  });
}

export async function listBgCsvJobs(): Promise<BgCsvJob[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    const t = db.transaction(STORE_META, "readonly");
    const s = t.objectStore(STORE_META);
    const req = s.getAll();
    req.onsuccess = () => {
      const arr = (req.result || []) as BgCsvJob[];
      arr.sort((a, b) => b.startedAt - a.startedAt);
      resolve(arr);
    };
    req.onerror = () => resolve([]);
  });
}

export async function getBgCsvJob(id: string): Promise<BgCsvJob | null> {
  const v = await tx<BgCsvJob>(STORE_META, "readonly", (s) => s.get(id));
  return (v as BgCsvJob) ?? null;
}

export async function saveBgCsvJob(job: BgCsvJob): Promise<void> {
  await tx(STORE_META, "readwrite", (s) => s.put(job));
}

export async function deleteBgCsvJob(id: string): Promise<void> {
  await tx(STORE_META, "readwrite", (s) => s.delete(id));
  await tx(STORE_ROWS, "readwrite", (s) => s.delete(id));
  await tx(STORE_CSV, "readwrite", (s) => s.delete(id));
}

export async function saveBgCsvRows(id: string, rows: unknown[]): Promise<void> {
  await tx(STORE_ROWS, "readwrite", (s) => s.put(rows, id));
}

export async function getBgCsvRows(id: string): Promise<unknown[]> {
  const v = await tx<unknown[]>(STORE_ROWS, "readonly", (s) => s.get(id));
  return (v as unknown[]) ?? [];
}

export async function saveBgCsvText(id: string, csv: string): Promise<void> {
  await tx(STORE_CSV, "readwrite", (s) => s.put(csv, id));
}

export async function getBgCsvText(id: string): Promise<string | null> {
  const v = await tx<string>(STORE_CSV, "readonly", (s) => s.get(id));
  return (v as string) ?? null;
}

/** Encontra job retomável mais recente: queued (não rodou), running (interrompido por reload) OU failed (retomar da etapa quebrada). */
export async function findResumableJob(): Promise<BgCsvJob | null> {
  const all = await listBgCsvJobs();
  return all.find((j) => j.status === "queued" || j.status === "running" || j.status === "failed") ?? null;
}

/** Sinaliza cancelamento cooperativo — o loop de exportação lê este flag a cada página. */
export async function requestCancelBgCsvJob(id: string): Promise<void> {
  const j = await getBgCsvJob(id);
  if (!j) return;
  await saveBgCsvJob({ ...j, cancelRequested: true });
}

/** Anexa um passo ao stepsLog e atualiza progressStep/progressPct/progressLabel. */
export async function appendBgCsvStep(
  id: string,
  step: BgCsvStep,
  progressPct?: number | null,
): Promise<void> {
  const j = await getBgCsvJob(id);
  if (!j) return;
  const stepsLog = [...(j.stepsLog ?? []), step].slice(-200); // cap defensivo
  await saveBgCsvJob({
    ...j,
    stepsLog,
    progressStep: step.code,
    progressLabel: step.label,
    progressPct: progressPct ?? j.progressPct ?? null,
  });
}

/** Anexa uma entrada de auditoria de notificação por e-mail. */
export async function appendBgCsvNotification(
  id: string,
  entry: BgCsvNotification,
): Promise<void> {
  const j = await getBgCsvJob(id);
  if (!j) return;
  const notifications = [...(j.notifications ?? []), entry].slice(-50);
  await saveBgCsvJob({
    ...j,
    notifications,
    notifiedAt: entry.ok ? entry.at : j.notifiedAt ?? null,
  });
}

/** Formata bytes para exibição humana. */
export function fmtBytes(n: number): string {
  if (!n || !isFinite(n)) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Política de retenção do histórico local
// ─────────────────────────────────────────────────────────────────────────────
// O histórico vive só no IndexedDB do navegador. Sem uma retenção,
// jobs, etapas e CSVs antigos ficam para sempre — inchando o storage e
// mantendo links assinados EXPIRADOS visíveis. Este bloco permite ao
// usuário definir por quantos dias manter registros, e faz a limpeza
// automaticamente na próxima montagem do painel.

const RETENTION_STORAGE_KEY = "bg-csv-retention-days";
export const BG_CSV_RETENTION_MIN_DAYS = 1;
export const BG_CSV_RETENTION_MAX_DAYS = 365;
export const BG_CSV_RETENTION_DEFAULT_DAYS = 30;

export function getRetentionDays(): number {
  try {
    const raw = localStorage.getItem(RETENTION_STORAGE_KEY);
    if (raw == null) return BG_CSV_RETENTION_DEFAULT_DAYS;
    const n = Number(raw);
    if (!Number.isFinite(n)) return BG_CSV_RETENTION_DEFAULT_DAYS;
    return Math.min(
      BG_CSV_RETENTION_MAX_DAYS,
      Math.max(BG_CSV_RETENTION_MIN_DAYS, Math.floor(n)),
    );
  } catch {
    return BG_CSV_RETENTION_DEFAULT_DAYS;
  }
}

export function setRetentionDays(n: number): number {
  const clamped = Math.min(
    BG_CSV_RETENTION_MAX_DAYS,
    Math.max(BG_CSV_RETENTION_MIN_DAYS, Math.floor(n)),
  );
  try { localStorage.setItem(RETENTION_STORAGE_KEY, String(clamped)); } catch { /* noop */ }
  return clamped;
}

export type BgCsvPruneResult = {
  removedJobs: number;
  clearedLinks: number; // jobs com sharedUrl expirado que tiveram link removido
  cutoff: number;
};

/**
 * Remove jobs finalizados (completed/canceled/failed) mais antigos que a
 * janela de retenção, incluindo suas linhas e CSVs. Preserva sempre jobs
 * ativos (running/queued) para não interromper exportações.
 * Também apaga metadados de link assinado JÁ EXPIRADO em jobs preservados,
 * mantendo o histórico visualmente limpo (o link expirou de qualquer jeito).
 */
export async function pruneOldBgCsvJobs(days = getRetentionDays()): Promise<BgCsvPruneResult> {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const all = await listBgCsvJobs();
  let removedJobs = 0;
  let clearedLinks = 0;
  for (const j of all) {
    const isTerminal = j.status === "completed" || j.status === "canceled" || j.status === "failed";
    const ref = j.finishedAt ?? j.startedAt;
    if (isTerminal && ref < cutoff) {
      await deleteBgCsvJob(j.id);
      removedJobs++;
      continue;
    }
    // Limpa marcações de link expirado (não invalida no servidor — só metadados locais).
    if (j.sharedUrl && j.sharedUrlExpiresAt && j.sharedUrlExpiresAt < Date.now() - 24 * 60 * 60 * 1000) {
      await saveBgCsvJob({ ...j, sharedUrl: null, sharedUrlExpiresAt: null });
      clearedLinks++;
    }
  }
  return { removedJobs, clearedLinks, cutoff };
}

