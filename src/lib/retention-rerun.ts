/**
 * MÓDULO INDEPENDENTE — Idempotência e auditoria da reexecução manual do
 * cron retention-cleanup.
 *
 * Lógica pura: monta a chave de claim (por execução + usuário + janela),
 * decide se um claim existente bloqueia a nova execução e monta a linha de
 * auditoria. Sem banco, rede ou React.
 */

export const RETENTION_RERUN_WINDOW_MINUTES = 5;

/**
 * Chave determinística: mesma execução + mesmo admin + mesma janela de
 * `windowMinutes` resulta na mesma chave, então a segunda tentativa é
 * bloqueada pelo índice único da tabela de claims.
 */
export function buildRerunClaimKey(
  runId: string,
  userId: string,
  now: Date = new Date(),
  windowMinutes: number = RETENTION_RERUN_WINDOW_MINUTES,
): string {
  const win = Math.max(1, Math.trunc(windowMinutes)) * 60_000;
  const bucket = Math.floor(now.getTime() / win);
  return `rerun:${runId}:${userId}:w${bucket}`;
}

export type RerunClaim = {
  claim_key: string;
  status: string;
  correlation_id: string | null;
  created_at: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  result?: Record<string, any> | null;
};

export type RerunDecision =
  | { proceed: true }
  | { proceed: false; reason: "in_progress" | "duplicate"; claim: RerunClaim };

/** Um claim `running` recente bloqueia; um claim concluído é duplicata. */
export function decideRerun(existing: RerunClaim | null | undefined): RerunDecision {
  if (!existing) return { proceed: true };
  if (existing.status === "running") return { proceed: false, reason: "in_progress", claim: existing };
  return { proceed: false, reason: "duplicate", claim: existing };
}

export function rerunBlockedMessage(decision: Extract<RerunDecision, { proceed: false }>): string {
  return decision.reason === "in_progress"
    ? "Já existe uma reexecução em andamento para esta execução. Aguarde a conclusão."
    : `Reexecução já realizada nesta janela (correlation id ${decision.claim.correlation_id ?? "—"}).`;
}

/** Linha para `admin_sensitive_audit`. */
export function buildRerunAuditRow(input: {
  actorId: string;
  runId: string;
  claimKey: string;
  correlationId: string | null;
  outcome: "started" | "success" | "error" | "blocked";
  detail?: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  summary?: Record<string, any> | null;
}): Record<string, unknown> {
  return {
    actor_id: input.actorId,
    action: `retention_rerun_${input.outcome}`,
    route: `/admin/retention-runs/${input.runId}`,
    target: input.runId,
    details: input.detail ?? `reexecução manual (${input.outcome})`,
    payload: {
      run_id: input.runId,
      claim_key: input.claimKey,
      correlation_id: input.correlationId,
      outcome: input.outcome,
      summary: input.summary ?? null,
      at: new Date().toISOString(),
    },
  };
}
