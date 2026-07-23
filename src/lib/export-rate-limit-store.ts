/**
 * Store leve (Zustand-like sem dep) para expor globalmente o estado de
 * bloqueio de rate-limit de exports. Cada bloqueio é indexado por `format`
 * e carrega o correlation_id que disparou o bloqueio + contagem regressiva
 * baseada em `retry_after_seconds` retornado por `check_export_rate_limit`.
 *
 * Consumidores usam `useExportBlock(format)` para desabilitar botões e
 * mostrar um contador regressivo com o correlation_id afetado.
 */
import { useSyncExternalStore } from "react";

export type ExportBlock = {
  format: string;
  correlationId: string;
  retryAfterSeconds: number;
  blockedAt: number;
};

const state = new Map<string, ExportBlock>();
const listeners = new Set<() => void>();
let tickTimer: ReturnType<typeof setInterval> | null = null;

function emit() {
  for (const l of listeners) l();
}

function ensureTicker() {
  if (tickTimer) return;
  tickTimer = setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [k, b] of state) {
      const remaining = Math.max(0, b.retryAfterSeconds - Math.floor((now - b.blockedAt) / 1000));
      if (remaining <= 0) { state.delete(k); changed = true; }
    }
    // Sempre emite tick para atualizar contadores.
    if (changed || state.size > 0) emit();
    if (state.size === 0 && tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  }, 1000);
}

export function blockExport(b: Omit<ExportBlock, "blockedAt">) {
  state.set(b.format, { ...b, blockedAt: Date.now() });
  ensureTicker();
  emit();
}

export function clearExportBlock(format: string) {
  if (state.delete(format)) emit();
}

export function getExportBlock(format: string): (ExportBlock & { remainingSeconds: number }) | null {
  const b = state.get(format);
  if (!b) return null;
  const remaining = Math.max(0, b.retryAfterSeconds - Math.floor((Date.now() - b.blockedAt) / 1000));
  if (remaining <= 0) { state.delete(format); return null; }
  return { ...b, remainingSeconds: remaining };
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

// Snapshot cache para manter identidade estável entre renders quando nada muda.
const snapCache = new Map<string, (ExportBlock & { remainingSeconds: number }) | null>();
function readSnap(format: string) {
  const cur = getExportBlock(format);
  const prev = snapCache.get(format) ?? null;
  if (
    (cur === null && prev === null) ||
    (cur && prev && cur.correlationId === prev.correlationId && cur.remainingSeconds === prev.remainingSeconds)
  ) {
    return prev;
  }
  snapCache.set(format, cur);
  return cur;
}

/**
 * Hook React: retorna o bloqueio ativo para o formato (com `remainingSeconds`)
 * ou `null`. Usa `useSyncExternalStore` para permanecer estável em SSR.
 */
export function useExportBlock(format: string) {
  return useSyncExternalStore(
    subscribe,
    () => readSnap(format),
    () => null,
  );
}
