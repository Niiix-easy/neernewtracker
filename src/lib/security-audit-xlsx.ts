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

/* ------------------------------------------------------------------ */
/* Exportação CSV — mesmas colunas do XLSX + contexto da auditoria     */
/* ------------------------------------------------------------------ */

export type SecurityAuditContext = {
  actorId?: string | null;
  actorEmail?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  correlationId: string;
  exportedAt?: string;
};

export type SecurityCsvRow = {
  secao: string;
  internal_id: string;
  finding: string;
  scanner: string;
  severidade: string;
  status: string;
  racional: string;
  evidencia_tipo: string;
  evidencia_trecho: string;
  evidencia_url: string;
  commit: string;
  verificado_em: string;
  correlation_id: string;
  actor_id: string;
  actor_email: string;
  client_ip: string;
  user_agent: string;
  exportado_em: string;
};

/**
 * Linhas do CSV: mantém as três seções do XLSX (Findings, Evidências,
 * Auditoria) e acrescenta actor, timestamp, IP e user agent em cada linha.
 */
export function buildSecurityAuditCsvRows(
  input: SecurityXlsxInput,
  ctx: SecurityAuditContext,
): SecurityCsvRow[] {
  const { findings, evidences, audit, generated } = buildSecuritySheets(input);
  const base = {
    correlation_id: ctx.correlationId,
    actor_id: ctx.actorId ?? "",
    actor_email: ctx.actorEmail ?? "",
    client_ip: ctx.clientIp ?? "",
    user_agent: ctx.userAgent ?? "",
    exportado_em: ctx.exportedAt ?? generated,
  };
  const empty = {
    finding: "",
    scanner: "",
    severidade: "",
    status: "",
    racional: "",
    evidencia_tipo: "",
    evidencia_trecho: "",
    evidencia_url: "",
    commit: "",
  };

  return [
    ...findings.map((f) => ({
      secao: "finding",
      internal_id: f.internal_id,
      ...empty,
      finding: f.finding,
      scanner: f.scanner,
      severidade: f.severidade,
      status: f.status,
      racional: f.racional,
      evidencia_url: f.evidencia_url,
      commit: f.commit,
      verificado_em: f.verificado_em,
      ...base,
    })),
    ...evidences.map((e) => ({
      secao: "evidencia",
      internal_id: e.internal_id,
      ...empty,
      evidencia_tipo: e.tipo,
      evidencia_trecho: e.trecho,
      verificado_em: e.verificado_em,
      ...base,
    })),
    ...audit.map((a) => ({
      secao: "auditoria",
      internal_id: a.internal_id,
      ...empty,
      status: a.status,
      verificado_em: a.verificado_em,
      ...base,
    })),
  ];
}

export function securityCsvFilename(filter?: string, at = Date.now()): string {
  return securityReportFilename(filter, at).replace(/\.xlsx$/, ".csv");
}

/** Gera e baixa o CSV equivalente ao relatório XLSX de segurança. */
export async function downloadSecurityAuditCsv(
  input: SecurityXlsxInput,
  ctx: SecurityAuditContext,
): Promise<string> {
  const { toCsv, downloadCsv } = await import("@/lib/csv");
  const rows = buildSecurityAuditCsvRows(input, ctx);
  const keys = Object.keys(
    rows[0] ?? {
      secao: "",
      internal_id: "",
      correlation_id: "",
    },
  ) as (keyof SecurityCsvRow)[];
  const csv = toCsv(
    rows,
    keys.map((k) => ({ key: k, header: k, value: (r: SecurityCsvRow) => r[k] ?? "" })),
  );
  const name = securityCsvFilename(input.filter);
  downloadCsv(name, csv);
  return name;
}
