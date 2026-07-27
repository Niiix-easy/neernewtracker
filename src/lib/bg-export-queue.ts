/**
 * Fila de exports do resumo (por aba/usuário).
 *
 * Complementa o semáforo de concorrência (`bg-csv-concurrency`) registrando
 * cada export com seu correlation id, formato, estado e progresso, para que a
 * UI mostre uma fila com barra de progresso por export.
 */
import { useSyncExternalStore } from "react";
import type { BgExportFileFormat } from "@/lib/background-export";

export type BgQueueState = "queued" | "running" | "done" | "error" | "canceled";

export type BgQueueEntry = {
  id: string;
  correlationId: string;
  format: BgExportFileFormat;
  state: BgQueueState;
  phase: string;
  processed: number;
  total: number;
  queuePosition: number;
  startedAt: number;
  finishedAt?: number;
  detail?: string;
};

const entries = new Map<string, BgQueueEntry>();
const listeners = new Set<() => void>();
let snapshot: BgQueueEntry[] = [];

function emit() {
  snapshot = [...entries.values()].sort((a, b) => a.startedAt - b.startedAt);
  for (const l of listeners) l();
}

export function enqueueBgExport(e: Omit<BgQueueEntry, "startedAt">): string {
  entries.set(e.id, { ...e, startedAt: Date.now() });
  emit();
  return e.id;
}

export function updateBgQueueEntry(id: string, patch: Partial<BgQueueEntry>): void {
  const cur = entries.get(id);
  if (!cur) return;
  entries.set(id, { ...cur, ...patch });
  emit();
}

export function finishBgQueueEntry(id: string, state: Exclude<BgQueueState, "queued" | "running">, detail?: string): void {
  const cur = entries.get(id);
  if (!cur) return;
  entries.set(id, { ...cur, state, detail, finishedAt: Date.now() });
  emit();
  // Mantém o item visível por um curto período para o usuário ler o desfecho.
  setTimeout(() => {
    entries.delete(id);
    emit();
  }, 20_000);
}

export function clearBgQueue(): void {
  entries.clear();
  emit();
}

export function listBgQueue(): BgQueueEntry[] {
  return snapshot;
}

/** Existe algum export ativo (na fila ou executando) nesta aba? */
export function hasActiveBgExport(): boolean {
  return snapshot.some((e) => e.state === "queued" || e.state === "running");
}

export function useBgExportQueue(): BgQueueEntry[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    () => snapshot,
    () => [],
  );
}
