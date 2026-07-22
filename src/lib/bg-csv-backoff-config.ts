// Configuração PERSISTENTE de backoff por ETAPA do feed de exports em background.
//
// Cada `BgCsvStep["code"]` pode ter uma política própria de retentativa
// (maxAttempts, baseDelayMs, maxDelayMs, factor, jitterMs). As preferências
// ficam em `localStorage` e são lidas por `runStepWithBackoff` quando o chamador
// não passa opções explícitas.
//
// Escopo: browser/SPA. Não afeta chamadas server-side.

import type { BgCsvStep } from "./bg-csv-history";

export type BgCsvStepCode = BgCsvStep["code"];

export type BackoffPolicy = {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  factor: number;
  jitterMs: number;
};

export const STEP_CODES: BgCsvStepCode[] = [
  "scanning", "assembling", "finalizing", "signing", "notifying", "custom",
];

export const BACKOFF_MIN_ATTEMPTS = 1;
export const BACKOFF_MAX_ATTEMPTS = 10;
export const BACKOFF_MIN_JITTER = 0;
export const BACKOFF_MAX_JITTER = 5000;
export const BACKOFF_MIN_BASE = 50;
export const BACKOFF_MAX_BASE = 60_000;

export const DEFAULT_POLICY: BackoffPolicy = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 8000,
  factor: 2,
  jitterMs: 250,
};

/** Defaults por etapa — podem ser sobrescritos pelo usuário via UI. */
export const DEFAULT_POLICY_BY_STEP: Record<BgCsvStepCode, BackoffPolicy> = {
  scanning:   { ...DEFAULT_POLICY, maxAttempts: 4, jitterMs: 300 },
  assembling: { ...DEFAULT_POLICY, maxAttempts: 3, jitterMs: 150 },
  finalizing: { ...DEFAULT_POLICY, maxAttempts: 2, jitterMs: 100 },
  signing:    { ...DEFAULT_POLICY, maxAttempts: 3, jitterMs: 200 },
  notifying:  { ...DEFAULT_POLICY, maxAttempts: 3, jitterMs: 250 },
  custom:     { ...DEFAULT_POLICY },
};

const LS_KEY = "nertracker.bg-csv.backoffByStep.v1";

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalize(p: Partial<BackoffPolicy> | null | undefined, fallback: BackoffPolicy): BackoffPolicy {
  const src = { ...fallback, ...(p ?? {}) };
  const base = clamp(src.baseDelayMs, BACKOFF_MIN_BASE, BACKOFF_MAX_BASE);
  const max = clamp(src.maxDelayMs, base, BACKOFF_MAX_BASE);
  const factor = Number.isFinite(src.factor) && src.factor > 1 ? Math.min(10, src.factor) : 2;
  return {
    maxAttempts: clamp(src.maxAttempts, BACKOFF_MIN_ATTEMPTS, BACKOFF_MAX_ATTEMPTS),
    baseDelayMs: base,
    maxDelayMs: max,
    factor,
    jitterMs: clamp(src.jitterMs, BACKOFF_MIN_JITTER, BACKOFF_MAX_JITTER),
  };
}

type Store = Partial<Record<BgCsvStepCode, Partial<BackoffPolicy>>>;

function readStore(): Store {
  if (!isBrowser()) return {};
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

function writeStore(store: Store): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(LS_KEY, JSON.stringify(store));
  } catch {
    /* ignora quota / privacy mode */
  }
}

/** Obtém a política efetiva para uma etapa (defaults + overrides do usuário). */
export function getBackoffPolicy(step: BgCsvStepCode): BackoffPolicy {
  const store = readStore();
  return normalize(store[step] ?? {}, DEFAULT_POLICY_BY_STEP[step]);
}

/** Obtém todas as políticas (para UI/relatório). */
export function getAllBackoffPolicies(): Record<BgCsvStepCode, BackoffPolicy> {
  const store = readStore();
  const out = {} as Record<BgCsvStepCode, BackoffPolicy>;
  for (const code of STEP_CODES) {
    out[code] = normalize(store[code] ?? {}, DEFAULT_POLICY_BY_STEP[code]);
  }
  return out;
}

/** Grava a política de uma etapa. Retorna a versão normalizada. */
export function setBackoffPolicy(step: BgCsvStepCode, policy: Partial<BackoffPolicy>): BackoffPolicy {
  const store = readStore();
  const normalized = normalize({ ...(store[step] ?? {}), ...policy }, DEFAULT_POLICY_BY_STEP[step]);
  store[step] = normalized;
  writeStore(store);
  notify();
  return normalized;
}

/** Restaura os defaults para uma etapa (remove overrides). */
export function resetBackoffPolicy(step: BgCsvStepCode): BackoffPolicy {
  const store = readStore();
  delete store[step];
  writeStore(store);
  notify();
  return DEFAULT_POLICY_BY_STEP[step];
}

/** Restaura todos os defaults. */
export function resetAllBackoffPolicies(): void {
  writeStore({});
  notify();
}

// ── Assinantes (para UI reagir a mudanças em outra aba/componente).
type Listener = () => void;
const listeners = new Set<Listener>();
function notify(): void {
  for (const l of listeners) {
    try { l(); } catch { /* isola */ }
  }
}
export function subscribeBackoffPolicies(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

// Sincroniza entre abas via evento `storage`.
if (isBrowser()) {
  window.addEventListener("storage", (e) => {
    if (e.key === LS_KEY) notify();
  });
}
