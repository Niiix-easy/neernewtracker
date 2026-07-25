/**
 * Cache local (localStorage) para eventos PIX por (scope + requestId).
 * Reduz refetches ao alternar filtros/rotas rapidamente. TTL curto para não
 * mascarar novos eventos por muito tempo.
 */
import type { PixEventRow } from "@/lib/pix-events-export";

const KEY = "neertracker.pix.events-cache.v1";
const TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 30;

type Entry = { key: string; at: number; rows: PixEventRow[] };

function readAll(): Entry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as Entry[]) : [];
  } catch { return []; }
}
function writeAll(list: Entry[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX_ENTRIES))); } catch { /* noop */ }
}

function keyOf(scope: string, requestId: string) {
  return `${scope}:${requestId}`;
}

export function getCachedPixEvents(scope: string, requestId: string): PixEventRow[] | undefined {
  const k = keyOf(scope, requestId);
  const list = readAll();
  const hit = list.find((e) => e.key === k);
  if (!hit) return undefined;
  if (Date.now() - hit.at > TTL_MS) return undefined;
  return hit.rows;
}

export function setCachedPixEvents(scope: string, requestId: string, rows: PixEventRow[]): void {
  const k = keyOf(scope, requestId);
  const list = readAll().filter((e) => e.key !== k);
  list.push({ key: k, at: Date.now(), rows });
  writeAll(list);
}

export function clearPixEventsCache(): void {
  try { localStorage.removeItem(KEY); } catch { /* noop */ }
}

export function invalidatePixEventsCache(scope: string, requestId: string): void {
  const k = keyOf(scope, requestId);
  const list = readAll().filter((e) => e.key !== k);
  writeAll(list);
}
