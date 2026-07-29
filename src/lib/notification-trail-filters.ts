/**
 * Filtros puros da trilha de execução por correlation_id.
 *
 * Sem I/O: usados no servidor (após a query keyset) e nos testes.
 */
import type { AttemptEntry } from "@/lib/notification-thresholds";

export const TRAIL_SOURCES = ["cron", "manual", "process"] as const;
export type TrailSource = (typeof TRAIL_SOURCES)[number];

export const ERROR_TYPES = [
  "none",
  "timeout",
  "network",
  "rate_limit",
  "auth",
  "validation",
  "database",
  "unknown",
] as const;
export type ErrorType = (typeof ERROR_TYPES)[number];

const PATTERNS: [ErrorType, RegExp][] = [
  ["timeout", /timeout|timed out|etimedout|deadline/i],
  ["network", /network|fetch failed|econnre|dns|socket|unreachable|502|503|504/i],
  ["rate_limit", /rate.?limit|too many requests|429|throttl/i],
  ["auth", /unauthorized|forbidden|401|403|jwt|token|permission/i],
  ["validation", /invalid|validation|schema|parse|zod|malformed|400/i],
  ["database", /duplicate key|constraint|deadlock|relation .* does not exist|postgres|pgrst/i],
];

/** Classifica a mensagem de erro em uma categoria estável para filtro. */
export function classifyErrorType(error: string | null | undefined): ErrorType {
  if (!error || !error.trim()) return "none";
  for (const [type, re] of PATTERNS) if (re.test(error)) return type;
  return "unknown";
}

export type TrailFilters = {
  from?: string | null;
  to?: string | null;
  sources?: TrailSource[] | null;
  outcomes?: string[] | null;
  errorTypes?: ErrorType[] | null;
  search?: string | null;
};

/** Aplica os filtros derivados (tipo de erro e busca livre) sobre a página. */
export function filterAttempts(attempts: AttemptEntry[], filters: TrailFilters): AttemptEntry[] {
  const types = filters.errorTypes?.length ? new Set(filters.errorTypes) : null;
  const term = filters.search?.trim().toLowerCase() || null;
  return attempts.filter((a) => {
    if (types && !types.has(classifyErrorType(a.error))) return false;
    if (term) {
      const hay = `${a.kind} ${a.outcome} ${a.statusAfter} ${a.source} ${a.error ?? ""}`.toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });
}

/** Resumo por categoria de erro — alimenta os chips do painel. */
export function countByErrorType(attempts: AttemptEntry[]): Record<ErrorType, number> {
  const out = Object.fromEntries(ERROR_TYPES.map((t) => [t, 0])) as Record<ErrorType, number>;
  for (const a of attempts) out[classifyErrorType(a.error)] += 1;
  return out;
}

/** Normaliza intervalo `datetime-local` (ou ISO) para ISO UTC. */
export function toIsoBound(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value.length === 16 ? `${value}:00` : value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
