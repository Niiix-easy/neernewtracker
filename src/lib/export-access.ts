/**
 * Política de acesso aos exports assinados (lógica pura, testável).
 *
 * Regras:
 * - Admin: pode gerar e baixar exports, inclusive em lote, sem teto extra.
 * - Usuário com privilégio (`export_privileges.can_export`): pode exportar
 *   uma única correlação, limitado a `max_rows`.
 * - Lote (2+ correlation_ids) exige `can_batch`.
 * - Qualquer outro perfil: negado.
 */

export type ExportPrivilegeRow = {
  can_export: boolean;
  can_batch: boolean;
  max_rows: number | null;
} | null;

export type ExportCapability = {
  canExport: boolean;
  canBatch: boolean;
  maxRows: number;
  /** Origem da permissão — usado em auditoria e mensagens. */
  source: "admin" | "privilege" | "none";
};

export const ADMIN_MAX_ROWS = 50_000;
export const DEFAULT_PRIVILEGE_MAX_ROWS = 5_000;

export function resolveExportCapability(
  isAdmin: boolean,
  privilege: ExportPrivilegeRow,
): ExportCapability {
  if (isAdmin) {
    return { canExport: true, canBatch: true, maxRows: ADMIN_MAX_ROWS, source: "admin" };
  }
  if (privilege?.can_export) {
    return {
      canExport: true,
      canBatch: privilege.can_batch === true,
      maxRows: Math.max(1, Math.min(privilege.max_rows ?? DEFAULT_PRIVILEGE_MAX_ROWS, ADMIN_MAX_ROWS)),
      source: "privilege",
    };
  }
  return { canExport: false, canBatch: false, maxRows: 0, source: "none" };
}

export type ExportRequestCheck =
  | { ok: true; limit: number }
  | { ok: false; code: "forbidden" | "batch_forbidden"; message: string };

/** Valida um pedido de export contra a capability, aplicando o teto de linhas. */
export function checkExportRequest(
  cap: ExportCapability,
  req: { correlationCount: number; limit: number },
): ExportRequestCheck {
  if (!cap.canExport) {
    return {
      ok: false,
      code: "forbidden",
      message: "Seu perfil não tem permissão para gerar exports assinados.",
    };
  }
  if (req.correlationCount > 1 && !cap.canBatch) {
    return {
      ok: false,
      code: "batch_forbidden",
      message: "Export em lote exige privilégio específico. Selecione apenas uma correlação.",
    };
  }
  return { ok: true, limit: Math.max(1, Math.min(req.limit, cap.maxRows)) };
}

/** Chave estável do export — identifica o checkpoint para retomada. */
export function buildExportKey(input: {
  correlationIds: string[];
  format: string;
  includeArchive: boolean;
  from: string | null;
  to: string | null;
  sources: string[];
  errorTypes: string[];
  search: string | null;
}): string {
  const norm = [
    [...input.correlationIds].sort().join(","),
    input.format,
    input.includeArchive ? "arc" : "cur",
    input.from ?? "",
    input.to ?? "",
    [...input.sources].sort().join("|"),
    [...input.errorTypes].sort().join("|"),
    input.search ?? "",
  ].join("::");
  // hash simples e determinístico (FNV-1a 32 bits) — chave de agrupamento,
  // não é usada para segurança.
  let h = 0x811c9dc5;
  for (let i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(16)}-${input.correlationIds.length}-${input.format}`;
}
