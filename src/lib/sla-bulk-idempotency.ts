/**
 * MÓDULO INDEPENDENTE — Idempotência e deduplicação das ações em lote de SLA.
 *
 * Lógica pura: gera a chave de deduplicação determinística da execução
 * (usuário + ação + conjunto de IDs), decide se uma execução recente deve
 * ser reaproveitada e se há execução concorrente do mesmo usuário.
 * Sem banco, rede ou React.
 */

export const DEDUPE_WINDOW_SECONDS = 120;
export const RUNNING_LOCK_SECONDS = 120;

export type ClaimRow = {
  id: string;
  user_id: string;
  action: string;
  dedupe_key: string;
  ids_count: number;
  status: string;
  result: unknown;
  window_seconds: number;
  created_at: string;
  finished_at: string | null;
};

/** Hash estável (FNV-1a, 32 bits em hex) — suficiente para deduplicar lotes. */
export function stableHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Chave determinística: a mesma seleção, ação e observação produzem a mesma
 * chave — independente da ordem em que os IDs chegaram.
 */
export function dedupeKey(input: {
  action: string;
  ids: string[];
  note?: string;
}): string {
  const ids = [...new Set(input.ids)].sort().join(",");
  const note = (input.note ?? "").trim().toLowerCase();
  return `${input.action}:${input.ids.length}:${stableHash(`${ids}|${note}`)}`;
}

export type ClaimDecision =
  | { kind: "proceed" }
  | { kind: "duplicate"; claimId: string; result: unknown; ageSeconds: number }
  | { kind: "locked"; claimId: string; ageSeconds: number };

export function ageSeconds(createdAt: string, now: Date = new Date()): number {
  const t = new Date(createdAt).getTime();
  if (!Number.isFinite(t)) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.round((now.getTime() - t) / 1000));
}

/**
 * Decide o que fazer diante das execuções já registradas do usuário:
 * - mesma chave concluída dentro da janela → duplicata (reaproveita resultado)
 * - qualquer execução `running` recente → bloqueio por concorrência
 */
export function decideClaim(
  existing: ClaimRow[],
  input: { key: string; window?: number; lock?: number },
  now: Date = new Date(),
): ClaimDecision {
  const window = input.window ?? DEDUPE_WINDOW_SECONDS;
  const lock = input.lock ?? RUNNING_LOCK_SECONDS;

  const running = existing.find((c) => c.status === "running" && ageSeconds(c.created_at, now) < lock);
  if (running) return { kind: "locked", claimId: running.id, ageSeconds: ageSeconds(running.created_at, now) };

  const dup = existing.find(
    (c) => c.dedupe_key === input.key && c.status === "done" && ageSeconds(c.created_at, now) < window,
  );
  if (dup)
    return { kind: "duplicate", claimId: dup.id, result: dup.result, ageSeconds: ageSeconds(dup.created_at, now) };

  return { kind: "proceed" };
}

export function lockedMessage(d: Extract<ClaimDecision, { kind: "locked" }>): string {
  return `Já existe uma ação em lote em andamento para o seu usuário (iniciada há ${d.ageSeconds}s). Aguarde a conclusão.`;
}

export function duplicateMessage(d: Extract<ClaimDecision, { kind: "duplicate" }>): string {
  return `Ação idêntica executada há ${d.ageSeconds}s — resultado reaproveitado sem alterar novamente os alertas.`;
}

/** Bloco de controles gravado no log de auditoria. */
export function idempotencyAuditBlock(input: {
  key: string;
  claimId: string | null;
  decision: ClaimDecision["kind"];
  window: number;
  lock: number;
}): Record<string, unknown> {
  return {
    idempotency_key: input.key,
    idempotency_claim_id: input.claimId,
    idempotency_decision: input.decision,
    dedupe_window_seconds: input.window,
    concurrency_lock_seconds: input.lock,
  };
}
