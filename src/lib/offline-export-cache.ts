/**
 * Cache persistente (IndexedDB) para páginas de download offline.
 * - Chave: `${correlationId}::${offset}` → payload de rows.
 * - `filterSignature` associada ao correlationId; se filtros mudarem, invalida.
 * - TTL default 7 dias; purge manual via `purgeCache()`.
 */
import { get, set, del, keys, entries, createStore } from "idb-keyval";

const store = createStore("nertracker-offline-export", "pages");
const metaStore = createStore("nertracker-offline-export", "meta");

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_PAGES = 500;

type RuntimeConfig = { ttlMs: number; maxPages: number };
let runtimeConfig: RuntimeConfig = { ttlMs: DEFAULT_TTL_MS, maxPages: DEFAULT_MAX_PAGES };

export function configureCache(cfg: Partial<RuntimeConfig>): void {
  runtimeConfig = { ...runtimeConfig, ...cfg };
}
export function getCacheConfig(): RuntimeConfig {
  return { ...runtimeConfig };
}
const TTL_MS = () => runtimeConfig.ttlMs;

export type CachedPage<T = unknown> = {
  correlationId: string;
  offset: number;
  rows: T[];
  storedAt: number;
  filterSignature: string;
  sha256?: string;
};

export type CacheMeta = {
  correlationId: string;
  filterSignature: string;
  totalExpected: number | null;
  startedAt: number;
  lastTouchedAt: number;
};

function pageKey(correlationId: string, offset: number): string {
  return `${correlationId}::${String(offset).padStart(10, "0")}`;
}

/** SHA-256 hex de um payload JSON-serializável (canonical stringify + Web Crypto). */
export async function sha256Hex(payload: unknown): Promise<string> {
  const enc = new TextEncoder().encode(JSON.stringify(payload));
  const buf = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function savePage<T>(page: CachedPage<T>): Promise<void> {
  const hash = page.sha256 ?? (await sha256Hex(page.rows));
  await set(pageKey(page.correlationId, page.offset), { ...page, sha256: hash }, store);
  const meta = (await get<CacheMeta>(page.correlationId, metaStore)) ?? {
    correlationId: page.correlationId,
    filterSignature: page.filterSignature,
    totalExpected: null,
    startedAt: Date.now(),
    lastTouchedAt: Date.now(),
  };
  meta.lastTouchedAt = Date.now();
  await set(page.correlationId, meta, metaStore);
}


export async function updateMeta(correlationId: string, patch: Partial<CacheMeta>): Promise<void> {
  const cur = (await get<CacheMeta>(correlationId, metaStore)) ?? null;
  if (!cur) return;
  await set(correlationId, { ...cur, ...patch, lastTouchedAt: Date.now() }, metaStore);
}

export async function loadAllPages<T>(
  correlationId: string,
  filterSignature: string,
): Promise<CachedPage<T>[]> {
  const all = (await entries(store)) as Array<[IDBValidKey, CachedPage<T>]>;
  const now = Date.now();
  const out: CachedPage<T>[] = [];
  for (const [k, v] of all) {
    if (typeof k !== "string" || !k.startsWith(`${correlationId}::`)) continue;
    if (v.filterSignature !== filterSignature) continue;
    if (now - v.storedAt > TTL_MS()) {
      await del(k, store);
      continue;
    }
    out.push(v);
  }
  return out.sort((a, b) => a.offset - b.offset);
}

export async function nextMissingOffset(
  correlationId: string,
  filterSignature: string,
  pageSize: number,
): Promise<number> {
  const pages = await loadAllPages(correlationId, filterSignature);
  if (pages.length === 0) return 0;
  // encontra o primeiro "buraco" ou o próximo após o último
  const offsets = new Set(pages.map((p) => p.offset));
  let i = 0;
  while (offsets.has(i)) i += pageSize;
  return i;
}

export async function purgeCorrelation(correlationId: string): Promise<void> {
  const ks = await keys(store);
  await Promise.all(
    ks
      .filter((k) => typeof k === "string" && (k as string).startsWith(`${correlationId}::`))
      .map((k) => del(k, store)),
  );
  await del(correlationId, metaStore);
}

export async function purgeAll(): Promise<{ pages: number; metas: number }> {
  const ps = await keys(store);
  const ms = await keys(metaStore);
  await Promise.all(ps.map((k) => del(k, store)));
  await Promise.all(ms.map((k) => del(k, metaStore)));
  return { pages: ps.length, metas: ms.length };
}

export async function purgeExpired(): Promise<number> {
  const all = (await entries(store)) as Array<[IDBValidKey, CachedPage]>;
  const now = Date.now();
  let n = 0;
  for (const [k, v] of all) {
    if (now - v.storedAt > TTL_MS()) {
      await del(k, store);
      n++;
    }
  }
  return n;
}

export async function listCachedCorrelations(): Promise<CacheMeta[]> {
  const all = (await entries(metaStore)) as Array<[IDBValidKey, CacheMeta]>;
  return all.map(([, v]) => v).sort((a, b) => b.lastTouchedAt - a.lastTouchedAt);
}

/** Conta páginas em cache para um correlation_id. */
export async function countPagesFor(correlationId: string): Promise<number> {
  const ks = await keys(store);
  return ks.filter((k) => typeof k === "string" && (k as string).startsWith(`${correlationId}::`)).length;
}

/** Estatísticas globais de armazenamento (páginas totais e estimativa em bytes). */
export async function getStorageUsage(): Promise<{
  totalPages: number;
  totalBytes: number;
  maxPages: number;
  atLimit: boolean;
}> {
  const all = (await entries(store)) as Array<[IDBValidKey, CachedPage]>;
  let totalBytes = 0;
  for (const [, v] of all) {
    try { totalBytes += JSON.stringify(v).length; } catch { /* noop */ }
  }
  return {
    totalPages: all.length,
    totalBytes,
    maxPages: runtimeConfig.maxPages,
    atLimit: all.length >= runtimeConfig.maxPages,
  };
}

/** Remove páginas mais antigas até atender o limite (LRU por storedAt). */
export async function enforceStorageLimit(): Promise<number> {
  const all = (await entries(store)) as Array<[IDBValidKey, CachedPage]>;
  if (all.length <= runtimeConfig.maxPages) return 0;
  const sorted = all.sort((a, b) => (a[1].storedAt ?? 0) - (b[1].storedAt ?? 0));
  const toDrop = sorted.slice(0, all.length - runtimeConfig.maxPages);
  await Promise.all(toDrop.map(([k]) => del(k, store)));
  return toDrop.length;
}
