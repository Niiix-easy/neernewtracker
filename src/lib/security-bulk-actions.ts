/**
 * MÓDULO INDEPENDENTE — Ações em lote (aceitar/revogar) para vários
 * internal_ids de uma vez, com rationale único por item OU compartilhado
 * pela seleção inteira. Puro: sem I/O, testável isoladamente.
 */

export type BulkMode = "accept" | "revoke";

/** Rationale mínimo aceito para cada modo. */
export const RATIONALE_MIN: Record<BulkMode, number> = {
  accept: 20,
  revoke: 10,
};

export type BulkTarget = {
  scanner_name: string;
  internal_id: string;
  finding_name?: string | null;
  severity?: string | null;
};

export type BulkItemInput = BulkTarget & { rationale?: string | null };

export type BulkPlanItem = BulkTarget & { rationale: string };

export type BulkPlan = {
  mode: BulkMode;
  items: BulkPlanItem[];
  invalid: Array<{ internal_id: string; reason: string }>;
  usedShared: number;
  usedPerItem: number;
};

/**
 * Monta o plano de execução em lote. Cada item usa seu rationale próprio
 * quando presente; caso contrário cai no rationale compartilhado.
 * Itens sem nenhum rationale válido são rejeitados (nunca silenciados).
 */
export function buildBulkPlan(input: {
  mode: BulkMode;
  items: BulkItemInput[];
  sharedRationale?: string | null;
}): BulkPlan {
  const min = RATIONALE_MIN[input.mode];
  const shared = (input.sharedRationale ?? "").trim();
  const sharedOk = shared.length >= min;

  const items: BulkPlanItem[] = [];
  const invalid: BulkPlan["invalid"] = [];
  const seen = new Set<string>();
  let usedShared = 0;
  let usedPerItem = 0;

  for (const raw of input.items) {
    const id = (raw.internal_id ?? "").trim();
    if (!id) continue;
    const key = `${raw.scanner_name}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const own = (raw.rationale ?? "").trim();
    if (own.length >= min) {
      usedPerItem += 1;
      items.push({ ...raw, internal_id: id, rationale: own });
      continue;
    }
    if (own.length > 0 && own.length < min) {
      invalid.push({
        internal_id: id,
        reason: `rationale próprio tem ${own.length} caractere(s); mínimo ${min}`,
      });
      continue;
    }
    if (sharedOk) {
      usedShared += 1;
      items.push({ ...raw, internal_id: id, rationale: shared });
      continue;
    }
    invalid.push({
      internal_id: id,
      reason: `sem rationale próprio e o rationale da seleção tem menos de ${min} caracteres`,
    });
  }

  return { mode: input.mode, items, invalid, usedShared, usedPerItem };
}

/** Divide o plano em lotes para não estourar limites do servidor. */
export function chunkBulkPlan(plan: BulkPlan, size = 25): BulkPlanItem[][] {
  const n = Math.max(1, Math.min(size, 100));
  const out: BulkPlanItem[][] = [];
  for (let i = 0; i < plan.items.length; i += n) out.push(plan.items.slice(i, i + n));
  return out;
}

export type BulkOutcome = {
  internal_id: string;
  ok: boolean;
  error?: string | null;
};

export type BulkSummary = {
  mode: BulkMode;
  requested: number;
  succeeded: number;
  failed: number;
  skipped: number;
  failedIds: string[];
};

export function summarizeBulk(
  plan: BulkPlan,
  outcomes: BulkOutcome[],
): BulkSummary {
  const succeeded = outcomes.filter((o) => o.ok).length;
  const failed = outcomes.filter((o) => !o.ok);
  return {
    mode: plan.mode,
    requested: plan.items.length,
    succeeded,
    failed: failed.length,
    skipped: plan.invalid.length,
    failedIds: failed.map((f) => f.internal_id),
  };
}

/** Mensagem curta em pt-BR para o toast/registro de auditoria. */
export function describeBulkSummary(s: BulkSummary): string {
  const verb = s.mode === "accept" ? "aceito(s)" : "revogado(s)";
  const parts = [`${s.succeeded} ${verb} de ${s.requested}`];
  if (s.failed) parts.push(`${s.failed} com erro`);
  if (s.skipped) parts.push(`${s.skipped} ignorado(s) por rationale inválido`);
  return parts.join(" · ");
}
