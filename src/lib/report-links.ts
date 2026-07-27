/**
 * Regras puras do link de download do relatório de auditoria.
 *
 * O token é emitido para um `correlation_id` e um usuário, é de USO ÚNICO e
 * expira após `expires_at`. Estas regras são testáveis sem backend e são
 * usadas pelo server function `consumeReportLink`.
 */

export type ReportLinkRow = {
  token: string;
  user_id: string;
  correlation_id: string;
  attempt_index: number | null;
  expires_at: string;
  used_at: string | null;
  max_uses: number;
  uses: number;
};

export type ReportLinkDenial =
  | "nao_encontrado"
  | "correlacao_invalida"
  | "expirado"
  | "ja_utilizado";

export type ReportLinkCheck =
  | { ok: true }
  | { ok: false; reason: ReportLinkDenial };

export function evaluateReportLink(
  row: ReportLinkRow | null | undefined,
  input: { userId: string; correlationId: string; now?: number },
): ReportLinkCheck {
  const now = input.now ?? Date.now();
  if (!row || row.user_id !== input.userId) return { ok: false, reason: "nao_encontrado" };
  if (row.correlation_id !== input.correlationId) return { ok: false, reason: "correlacao_invalida" };
  if (now > new Date(row.expires_at).getTime()) return { ok: false, reason: "expirado" };
  if (row.used_at || row.uses >= row.max_uses) return { ok: false, reason: "ja_utilizado" };
  return { ok: true };
}
