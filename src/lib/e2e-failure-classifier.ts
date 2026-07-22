/**
 * Classificador heurístico para falhas de testes E2E.
 * Analisa error_message + logs (console/network/trace) e devolve
 * a categoria mais provável junto com trechos relevantes para triagem.
 *
 * Categorias:
 *  - UI      → falha de asserção, seletor, timeout de elemento, screenshot diff
 *  - Network → 4xx/5xx, ERR_CONNECTION, timeout de request, CORS
 *  - Auth    → 401/403, invalid_credentials, missing session, forbidden
 *  - DB      → RLS, policy, permission denied, constraint, migration
 *  - Unknown → nenhuma regra bateu
 */
export type FailureCategory = "UI" | "Network" | "Auth" | "DB" | "Unknown";

export interface ClassificationResult {
  category: FailureCategory;
  confidence: "high" | "medium" | "low";
  reasons: string[];
  highlights: string[];
}

interface Rule {
  cat: FailureCategory;
  pattern: RegExp;
  reason: string;
  weight: number;
}

const RULES: Rule[] = [
  // Auth (mais específico primeiro)
  { cat: "Auth", pattern: /invalid[_ ]login[_ ]credentials|invalid_grant|invalid_credentials/i, reason: "credenciais inválidas", weight: 3 },
  { cat: "Auth", pattern: /\b401\b|unauthorized|no authorization header|bearer.*missing/i, reason: "401/Unauthorized", weight: 3 },
  { cat: "Auth", pattern: /\b403\b|forbidden|permission denied for/i, reason: "403/Forbidden", weight: 2 },
  { cat: "Auth", pattern: /session (expired|missing|not found)|refresh.*token/i, reason: "sessão ausente/expirada", weight: 2 },

  // DB
  { cat: "DB", pattern: /row[- ]level security|new row violates row-level|policy for/i, reason: "violação de RLS/policy", weight: 3 },
  { cat: "DB", pattern: /permission denied for (table|schema|relation)/i, reason: "GRANT ausente no PostgREST", weight: 3 },
  { cat: "DB", pattern: /duplicate key value|foreign key constraint|check constraint|not-null constraint/i, reason: "constraint do Postgres", weight: 2 },
  { cat: "DB", pattern: /Expected 3 parts in JWT/i, reason: "chave sb_ opaca enviada como JWT", weight: 3 },

  // Network
  { cat: "Network", pattern: /\b5\d{2}\b|Internal Server Error|Bad Gateway|Gateway Timeout|Service Unavailable/i, reason: "5xx no servidor", weight: 3 },
  { cat: "Network", pattern: /ERR_CONNECTION|ECONNREFUSED|ECONNRESET|ETIMEDOUT|net::ERR_/i, reason: "erro de conexão", weight: 3 },
  { cat: "Network", pattern: /Failed to fetch|NetworkError|fetch failed/i, reason: "fetch falhou", weight: 2 },
  { cat: "Network", pattern: /CORS|Access-Control-Allow-Origin/i, reason: "bloqueio de CORS", weight: 2 },
  { cat: "Network", pattern: /\b(404|429)\b/i, reason: "resposta HTTP anômala", weight: 1 },

  // UI (mais genérico por último)
  { cat: "UI", pattern: /locator\.|waiting for (selector|locator)|element is not (visible|attached)|Timeout .* exceeded while waiting/i, reason: "timeout de locator/elemento", weight: 3 },
  { cat: "UI", pattern: /expect\(.*\)\.to|toBeVisible|toHaveText|toHaveURL|snapshot .* differs/i, reason: "asserção do Playwright/vitest falhou", weight: 2 },
  { cat: "UI", pattern: /screenshot .* differs|pixel difference/i, reason: "diff visual", weight: 2 },
  { cat: "UI", pattern: /hydration|Text content did not match|Warning: Expected server HTML/i, reason: "mismatch de hidratação", weight: 2 },
];

const CATEGORY_LABEL: Record<FailureCategory, string> = {
  UI: "Interface",
  Network: "Rede",
  Auth: "Autenticação",
  DB: "Banco de dados",
  Unknown: "Não classificado",
};

export function labelForCategory(c: FailureCategory): string {
  return CATEGORY_LABEL[c];
}

/**
 * Extrai até `max` linhas relevantes do texto de logs que casam com padrões
 * de erro conhecidos, para exibição resumida.
 */
function extractHighlights(text: string, max = 6): string[] {
  const lines = text.split(/\r?\n/);
  const hits: string[] = [];
  const noisy = /^(\s*at\s|node_modules|Trace:|\s*$)/;
  for (const line of lines) {
    if (noisy.test(line)) continue;
    if (RULES.some((r) => r.pattern.test(line))) {
      const trimmed = line.trim().slice(0, 260);
      if (!hits.includes(trimmed)) hits.push(trimmed);
      if (hits.length >= max) break;
    }
  }
  return hits;
}

export function classifyFailure(input: {
  errorMessage?: string | null;
  logs?: string | null;
}): ClassificationResult {
  const blob = [input.errorMessage ?? "", input.logs ?? ""].join("\n");
  if (!blob.trim()) {
    return { category: "Unknown", confidence: "low", reasons: [], highlights: [] };
  }

  const scores: Record<FailureCategory, number> = { UI: 0, Network: 0, Auth: 0, DB: 0, Unknown: 0 };
  const reasons: string[] = [];

  for (const rule of RULES) {
    const matches = blob.match(rule.pattern);
    if (matches) {
      scores[rule.cat] += rule.weight;
      reasons.push(`${labelForCategory(rule.cat)}: ${rule.reason}`);
    }
  }

  let winner: FailureCategory = "Unknown";
  let best = 0;
  for (const c of ["Auth", "DB", "Network", "UI"] as FailureCategory[]) {
    if (scores[c] > best) {
      best = scores[c];
      winner = c;
    }
  }

  const confidence: "high" | "medium" | "low" =
    best >= 4 ? "high" : best >= 2 ? "medium" : best >= 1 ? "low" : "low";

  return {
    category: winner,
    confidence,
    reasons: Array.from(new Set(reasons)).slice(0, 8),
    highlights: extractHighlights(blob),
  };
}
