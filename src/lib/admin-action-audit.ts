/**
 * MÓDULO INDEPENDENTE — Auditoria de ações do Admin (parte pura).
 *
 * Unifica quatro origens em um formato único e exporta em CSV/JSON:
 *  - cancelamentos  (`trail_export_downloads` com status `canceled`)
 *  - retomadas      (`export_resume_audit`)
 *  - revalidações   (`admin_sensitive_audit` com ação de revalidação/integridade)
 *  - ações manuais  (`admin_sensitive_audit` demais ações)
 */
export const AUDIT_MODULES = [
  "cancelamento",
  "retomada",
  "revalidacao",
  "acao_manual",
] as const;

export type AuditModule = (typeof AUDIT_MODULES)[number];

export type AdminAuditEntry = {
  id: string;
  module: AuditModule;
  action: string;
  actorUserId: string | null;
  actorEmail: string | null;
  target: string | null;
  correlationId: string | null;
  details: string | null;
  createdAt: string;
};

export type AdminAuditFilters = {
  userId: string | null;
  module: AuditModule | null;
  from: string | null;
  to: string | null;
};

const REVALIDATION_ACTIONS = new Set([
  "export_revalidate",
  "export_integrity_revalidate",
  "integrity_revalidate",
]);

export function classifySensitiveAction(action: string): AuditModule {
  return REVALIDATION_ACTIONS.has(action) ? "revalidacao" : "acao_manual";
}

export function unifyAdminAudit(input: {
  cancels: any[];
  resumes: any[];
  sensitive: any[];
}): AdminAuditEntry[] {
  const out: AdminAuditEntry[] = [];

  for (const r of input.cancels ?? []) {
    out.push({
      id: `cancel:${r.id}`,
      module: "cancelamento",
      action: "export_download_canceled",
      actorUserId: r.actor_user_id ?? null,
      actorEmail: r.actor_email ?? null,
      target: r.filters?.exportKey ?? r.correlation_id ?? null,
      correlationId: r.correlation_id ?? null,
      details: r.filters?.reason ?? `linhas incluídas: ${r.rows_returned ?? 0}`,
      createdAt: r.created_at,
    });
  }

  for (const r of input.resumes ?? []) {
    out.push({
      id: `resume:${r.id}`,
      module: "retomada",
      action: "export_resumed",
      actorUserId: r.user_id ?? null,
      actorEmail: r.actor_email ?? null,
      target: r.export_key ?? null,
      correlationId: (r.correlation_ids ?? [])[0] ?? null,
      details: `${r.reason ?? "retomada"} · ${r.resumed_rows ?? 0} linhas retomadas · +${r.rows_added ?? 0}`,
      createdAt: r.created_at,
    });
  }

  for (const r of input.sensitive ?? []) {
    out.push({
      id: `sensitive:${r.id}`,
      module: classifySensitiveAction(String(r.action ?? "")),
      action: String(r.action ?? ""),
      actorUserId: r.actor_id ?? null,
      actorEmail: r.actor_email ?? null,
      target: r.target ?? r.route ?? null,
      correlationId: r.payload?.correlationId ?? r.payload?.correlation_id ?? null,
      details: r.details ?? null,
      createdAt: r.created_at,
    });
  }

  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** Filtro em memória — espelha exatamente os filtros aplicados no servidor. */
export function filterAdminAudit(
  rows: AdminAuditEntry[],
  f: AdminAuditFilters,
): AdminAuditEntry[] {
  return rows.filter((r) => {
    if (f.userId && r.actorUserId !== f.userId) return false;
    if (f.module && r.module !== f.module) return false;
    if (f.from && r.createdAt < f.from) return false;
    if (f.to && r.createdAt > f.to) return false;
    return true;
  });
}

const CSV_HEADER = [
  "created_at",
  "module",
  "action",
  "actor_user_id",
  "actor_email",
  "target",
  "correlation_id",
  "details",
];

function cell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function adminAuditToCsv(rows: AdminAuditEntry[]): string {
  const lines = [CSV_HEADER.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.createdAt,
        r.module,
        r.action,
        r.actorUserId,
        r.actorEmail,
        r.target,
        r.correlationId,
        r.details,
      ]
        .map(cell)
        .join(","),
    );
  }
  return lines.join("\n");
}

export function adminAuditToJson(
  rows: AdminAuditEntry[],
  filters: AdminAuditFilters,
): string {
  return JSON.stringify(
    { generatedAt: new Date().toISOString(), filters, total: rows.length, entries: rows },
    null,
    2,
  );
}

export function adminAuditFilename(ext: "csv" | "json", f: AdminAuditFilters): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const parts = ["auditoria-admin", f.module ?? "todos", f.userId ? "user" : "geral", stamp];
  return `${parts.join("_")}.${ext}`;
}
