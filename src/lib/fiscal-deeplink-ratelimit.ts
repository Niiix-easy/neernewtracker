/**
 * Rate limit client-side para tentativas de deep-link fiscal inválidas.
 *
 * Janela deslizante em `sessionStorage`: se o número de tentativas dentro
 * da janela ultrapassar `LIMIT`, os registros individuais no
 * `admin_sensitive_audit` param — em vez disso, apenas UMA entrada
 * agregada é enfileirada por janela (`aggregated: true`, com contagem,
 * primeira/última ocorrência e amostra de motivos).
 *
 * Motivação: evitar flood de auditoria quando um bot ou script tenta
 * variações inválidas em rajada.
 */
const STORAGE_KEY = "neertracker.fiscal-deeplink-rl";
const AGG_KEY = "neertracker.fiscal-deeplink-rl-agg";

export const RL_WINDOW_MS = 60_000;
export const RL_LIMIT = 5;

type Attempt = { at: number; reasons: string[] };
type AggState = {
  windowStartedAt: number;
  count: number;
  firstAt: number;
  lastAt: number;
  sampleReasons: string[];
  sampleReceived: Record<string, string>;
  loggedAggregated: boolean;
};

function nowMs() { return Date.now(); }

function readAttempts(): Attempt[] {
  if (typeof sessionStorage === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function writeAttempts(list: Attempt[]) {
  if (typeof sessionStorage === "undefined") return;
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch { /* noop */ }
}

function readAgg(): AggState | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(AGG_KEY);
    return raw ? JSON.parse(raw) as AggState : null;
  } catch { return null; }
}

function writeAgg(s: AggState | null) {
  if (typeof sessionStorage === "undefined") return;
  try {
    if (s) sessionStorage.setItem(AGG_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(AGG_KEY);
  } catch { /* noop */ }
}

export type RateLimitDecision =
  | { action: "log-individual" }
  | { action: "suppress" }
  | {
      action: "log-aggregated";
      count: number;
      firstAt: string;
      lastAt: string;
      sampleReasons: string[];
      sampleReceived: Record<string, string>;
    };

/**
 * Registra uma tentativa e decide o que o caller deve fazer:
 * - `log-individual`: registre normalmente no audit
 * - `log-aggregated`: registre apenas UMA entrada agregada (essa)
 * - `suppress`: já foi agregado nesta janela, não faça nada
 */
export function recordAttempt(
  reasons: string[],
  received: Record<string, string>,
  opts: { windowMs?: number; limit?: number } = {},
): RateLimitDecision {
  const windowMs = opts.windowMs ?? RL_WINDOW_MS;
  const limit = opts.limit ?? RL_LIMIT;
  const t = nowMs();

  const attempts = readAttempts().filter((a) => t - a.at < windowMs);
  attempts.push({ at: t, reasons });
  writeAttempts(attempts);

  if (attempts.length <= limit) {
    // ainda dentro do limite — resetar agregação se existir de janela antiga
    const prev = readAgg();
    if (prev && t - prev.windowStartedAt >= windowMs) writeAgg(null);
    return { action: "log-individual" };
  }

  // Excedeu — agregar
  const prev = readAgg();
  if (prev && t - prev.windowStartedAt < windowMs) {
    prev.count += 1;
    prev.lastAt = t;
    if (prev.sampleReasons.length < 5) {
      for (const r of reasons) if (prev.sampleReasons.length < 5) prev.sampleReasons.push(r);
    }
    writeAgg(prev);
    return { action: "suppress" };
  }

  const agg: AggState = {
    windowStartedAt: attempts[0].at,
    count: attempts.length,
    firstAt: attempts[0].at,
    lastAt: t,
    sampleReasons: reasons.slice(0, 5),
    sampleReceived: received,
    loggedAggregated: true,
  };
  writeAgg(agg);
  return {
    action: "log-aggregated",
    count: agg.count,
    firstAt: new Date(agg.firstAt).toISOString(),
    lastAt: new Date(agg.lastAt).toISOString(),
    sampleReasons: agg.sampleReasons,
    sampleReceived: agg.sampleReceived,
  };
}

/** Reseta o estado — útil para testes. */
export function resetRateLimit() {
  writeAttempts([]);
  writeAgg(null);
}
