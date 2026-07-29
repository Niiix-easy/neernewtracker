/**
 * Monta o registro de auditoria da exportação XLSX de segurança.
 *
 * Módulo puro para que o fluxo (quem exportou, timestamp, internal_ids e
 * correlation_id) possa ser verificado por testes automatizados.
 */

export type SecurityExportAuditInput = {
  correlationId: string;
  internalIds: string[];
  fileName: string;
  filter?: string | null;
  statusFilter?: string | null;
  exportedAt: string;
  actorEmail?: string | null;
};

export type SecurityExportAuditEntry = {
  action: "export_xlsx";
  route: string;
  target: string;
  details: string;
  payload: Record<string, unknown>;
};

export const SECURITY_EXPORT_ROUTE = "/admin/security-findings";

/** Gera um correlation_id único por exportação. */
export function buildSecurityExportCorrelationId(now = Date.now(), rand = Math.random()): string {
  return `secxlsx-${now.toString(36)}-${rand.toString(36).slice(2, 8)}`;
}

export function buildSecurityExportAuditEntry(
  input: SecurityExportAuditInput,
): SecurityExportAuditEntry {
  const ids = [...input.internalIds];
  return {
    action: "export_xlsx",
    route: SECURITY_EXPORT_ROUTE,
    target: input.correlationId,
    details: `XLSX de segurança exportado (${ids.length} finding(s)) em ${input.exportedAt}. Arquivo: ${input.fileName}.`,
    payload: {
      correlation_id: input.correlationId,
      internal_ids: ids,
      internal_ids_count: ids.length,
      filter: input.filter || null,
      status_filter: input.statusFilter || null,
      file_name: input.fileName,
      exported_at: input.exportedAt,
      actor_email: input.actorEmail ?? null,
    },
  };
}
