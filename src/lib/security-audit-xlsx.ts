/**
 * Relatório XLSX de segurança e auditoria por internal_id / correlation_id.
 *
 * Reúne, em três abas:
 * - "Findings": internal_id, severidade, status, racional e evidência.
 * - "Evidências": políticas/trechos relevantes por internal_id.
 * - "Auditoria": timestamps das verificações (correlation_id quando houver).
 */

export type SecurityFindingRow = {
  internal_id: string;
  finding_name?: string | null;
  scanner_name?: string | null;
  severity?: string | null;
  status?: string | null;
  rationale?: string | null;
  evidence_url?: string | null;
  commit_sha?: string | null;
  handled_at?: string | null;
  correlation_id?: string | null;
};

export type SecurityEvidence = {
  internal_id: string;
  kind: string;
  detail: string;
};

/** Evidências fixas (políticas/GRANTs aplicados) por internal_id remediado. */
export const KNOWN_EVIDENCES: SecurityEvidence[] = [
  {
    internal_id: "SUPA_anon_security_definer_function_executable",
    kind: "GRANT",
    detail:
      "REVOKE EXECUTE ON FUNCTION public.referral_invite_status(text), public.referral_code_exists(text) FROM anon, public; GRANT EXECUTE ... TO service_role;",
  },
  {
    internal_id: "pixel_events_realtime_no_select_policy",
    kind: "RLS",
    detail:
      "REVOKE ALL ON public.pixel_events FROM anon; GRANT SELECT TO authenticated (restrito por policy de admin); GRANT ALL TO service_role.",
  },
  {
    internal_id: "referral_invites_no_public_select_gap",
    kind: "RLS",
    detail:
      "REVOKE ALL ON public.referral_invites FROM anon, authenticated; RLS habilitada com política exclusiva de service_role.",
  },
  {
    internal_id: "marketplace_channel_mappings_no_service_role_write_check",
    kind: "GRANT",
    detail: "REVOKE ALL ON public.marketplace_channel_mappings FROM anon; escrita apenas via service_role.",
  },
];

export function evidencesFor(internalId: string): SecurityEvidence[] {
  return KNOWN_EVIDENCES.filter((e) => e.internal_id === internalId);
}

export type SecurityXlsxInput = {
  rows: SecurityFindingRow[];
  /** Filtro opcional por internal_id ou correlation_id. */
  filter?: string;
  generatedAt?: number;
};

export function filterFindings(rows: SecurityFindingRow[], filter?: string): SecurityFindingRow[] {
  const needle = (filter ?? "").trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter(
    (r) =>
      r.internal_id?.toLowerCase().includes(needle) ||
      (r.correlation_id ?? "").toLowerCase().includes(needle),
  );
}

export function buildSecuritySheets(input: SecurityXlsxInput) {
  const rows = filterFindings(input.rows, input.filter);
  const generated = new Date(input.generatedAt ?? Date.now()).toISOString();

  const findings = rows.map((r) => ({
    internal_id: r.internal_id,
    finding: r.finding_name ?? "",
    scanner: r.scanner_name ?? "",
    severidade: r.severity ?? "",
    status: r.status ?? "",
    racional: r.rationale ?? "",
    evidencia_url: r.evidence_url ?? "",
    commit: r.commit_sha ?? "",
    correlation_id: r.correlation_id ?? "",
    verificado_em: r.handled_at ?? "",
  }));

  const evidences = rows.flatMap((r) =>
    evidencesFor(r.internal_id).map((e) => ({
      internal_id: e.internal_id,
      tipo: e.kind,
      trecho: e.detail,
      verificado_em: r.handled_at ?? generated,
    })),
  );

  const audit = rows.map((r) => ({
    internal_id: r.internal_id,
    correlation_id: r.correlation_id ?? "",
    status: r.status ?? "",
    verificado_em: r.handled_at ?? "",
    gerado_em: generated,
  }));

  return { findings, evidences, audit, generated };
}

export function securityReportFilename(filter?: string, at = Date.now()): string {
  const stamp = new Date(at).toISOString().replace(/[:.]/g, "-");
  const suffix = filter ? `-${filter.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)}` : "";
  return `seguranca-auditoria${suffix}-${stamp}.xlsx`;
}

/** Gera e baixa o XLSX no navegador. */
export async function downloadSecurityAuditXlsx(input: SecurityXlsxInput): Promise<string> {
  const XLSX = await import("xlsx");
  const { findings, evidences, audit } = buildSecuritySheets(input);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(findings), "Findings");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(evidences), "Evidencias");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(audit), "Auditoria");
  const bytes = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
  const name = securityReportFilename(input.filter);
  const url = URL.createObjectURL(
    new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return name;
}
