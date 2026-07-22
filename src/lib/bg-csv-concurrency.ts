// Semáforo em memória + config persistida em localStorage para limitar
// quantas exportações CSV em background podem rodar em paralelo por aba.
//
// Objetivo: evitar sobrecarga do servidor (várias varreduras por cursor
// simultâneas) e dar feedback ao usuário quando um job for enfileirado.
//
// Escopo: por aba do navegador. Não coordena entre abas — cada aba tem
// seu próprio semáforo, mas todas leem o mesmo limite persistido.

const STORAGE_KEY = "bg-csv-max-concurrent";
export const BG_CSV_MIN_CONCURRENT = 1;
export const BG_CSV_MAX_CONCURRENT = 5;
export const BG_CSV_DEFAULT_CONCURRENT = 1;

/** Ouvintes de mudança nas estatísticas (para UI reativa sem prop-drilling). */
type Listener = (stats: BgCsvSlotStats) => void;
const listeners = new Set<Listener>();

export type BgCsvSlotStats = {
  running: number;
  waiting: number;
  max: number;
};

let running = 0;
type Waiter = { resolve: () => void; enqueuedAt: number };
const waiters: Waiter[] = [];

export function getMaxConcurrent(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const n = raw == null ? BG_CSV_DEFAULT_CONCURRENT : Number(raw);
    if (!Number.isFinite(n)) return BG_CSV_DEFAULT_CONCURRENT;
    return Math.min(BG_CSV_MAX_CONCURRENT, Math.max(BG_CSV_MIN_CONCURRENT, Math.floor(n)));
  } catch {
    return BG_CSV_DEFAULT_CONCURRENT;
  }
}

export function setMaxConcurrent(n: number): void {
  const clamped = Math.min(BG_CSV_MAX_CONCURRENT, Math.max(BG_CSV_MIN_CONCURRENT, Math.floor(n)));
  try { localStorage.setItem(STORAGE_KEY, String(clamped)); } catch { /* noop */ }
  // Ao aumentar o limite, libera imediatamente os que couberem.
  drain();
  emit();
}

export function currentSlotStats(): BgCsvSlotStats {
  return { running, waiting: waiters.length, max: getMaxConcurrent() };
}

export function subscribeSlotStats(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function emit(): void {
  const s = currentSlotStats();
  listeners.forEach((l) => { try { l(s); } catch { /* noop */ } });
}

function drain(): void {
  const max = getMaxConcurrent();
  while (running < max && waiters.length > 0) {
    const w = waiters.shift()!;
    running++;
    w.resolve();
  }
}

/**
 * Adquire um slot de execução. Se todos os slots estiverem ocupados,
 * aguarda na fila e retorna `{ waited: true, queuePosition }`.
 *
 * Chame `releaseSlot()` obrigatoriamente no `finally`.
 */
export async function acquireSlot(): Promise<{ waited: boolean; queuePosition: number; waitedMs: number }> {
  const max = getMaxConcurrent();
  if (running < max) {
    running++;
    emit();
    return { waited: false, queuePosition: 0, waitedMs: 0 };
  }
  const queuePosition = waiters.length + 1;
  const enqueuedAt = Date.now();
  await new Promise<void>((resolve) => {
    waiters.push({ resolve, enqueuedAt });
    emit();
  });
  emit();
  return { waited: true, queuePosition, waitedMs: Date.now() - enqueuedAt };
}

export function releaseSlot(): void {
  running = Math.max(0, running - 1);
  drain();
  emit();
}
