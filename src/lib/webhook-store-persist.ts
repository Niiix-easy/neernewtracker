/**
 * Persistência opcional em arquivo JSON para o modo demo sem Cloud.
 *
 * Ativa quando `WEBHOOK_STORE_FILE=/caminho/store.json` está definido.
 * Mantém idempotência, rate-limit, failed queue e histórico consistentes
 * após reinícios do worker de dev — substituto local do Lovable Cloud.
 *
 * Não usa fs em Cloudflare Worker de produção; a checagem do env var
 * garante que nada é lido/escrito quando não configurado.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Snapshot = {
  processedKeys: Array<[string, number]>;
  failed: unknown[];
  buckets: Array<[string, number[]]>;
  attempts: unknown[];
  attemptViews: unknown[];
};

function path(): string | null {
  return process.env.WEBHOOK_STORE_FILE?.trim() || null;
}

export function loadSnapshot(): Snapshot | null {
  const p = path();
  if (!p || !existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8")) as Snapshot;
  } catch (e) {
    console.warn("[webhook-store] snapshot load failed:", (e as Error).message);
    return null;
  }
}

let writeTimer: ReturnType<typeof setTimeout> | null = null;
let pending: (() => Snapshot) | null = null;

/** Grava snapshot debounced (200ms) para não bloquear caminho quente. */
export function saveSnapshotDebounced(get: () => Snapshot): void {
  const p = path();
  if (!p) return;
  pending = get;
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    const snap = pending?.();
    pending = null;
    if (!snap) return;
    try {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, JSON.stringify(snap), "utf8");
    } catch (e) {
      console.warn("[webhook-store] snapshot save failed:", (e as Error).message);
    }
  }, 200);
}

export function isFileMode(): boolean {
  return !!path();
}
