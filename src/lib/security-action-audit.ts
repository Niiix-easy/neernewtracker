/**
 * MÓDULO INDEPENDENTE — Trilha de auditoria das ações de segurança
 * (/admin/security-exceptions).
 *
 * Registra e exporta quem fez o quê, quando, com qual correlation id e sobre
 * quais internal_ids. Lógica pura para permitir testes automatizados.
 */

export const SECURITY_AUDIT_ROUTE = "/admin/security-exceptions";

export type SecurityAuditAction =
  | "rescan_triggered"
  | "finding_accepted"
  | "finding_unaccepted"
  | "diff_exported"
  | "scan_exported"
  | "schedule_updated"
  | "baseline_recorded"
  | "notify_retried"
  | "retention_saved"
  | "retention_purged"
  | "health_down_alert"
  | "audit_exported";

export type SecurityAuditRawRow = {
  id?: string;
  action: string;
  actor_id?: string | null;
  actor_email?: string | null;
  route?: string | null;
  target?: string | null;
  details?: string | null;
  payload?: Record<string, unknown> | null;
  created_at?: string | null;
};

export type SecurityAuditEntry = {
  id: string;
  created_at: string;
  action: string;
  actor: string;
  correlation_id: string;
  internal_ids: string[];
  details: string;
};

const str = (v: unknown): string => (typeof v === "string" && v.trim() ? v.trim() : "");

/** Gera um correlation id único por ação de segurança. */
export function buildSecurityCorrelationId(
  prefix = "secact",
  now = Date.now(),
  rand = Math.random(),
): string {
  return `${prefix}-${now.toString(36)}-${rand.toString(36).slice(2, 8)}`;
}

/** Monta a linha a ser inserida em `admin_sensitive_audit`. */
export function buildSecurityAuditRecord(input: {
  action: SecurityAuditAction;
  correlationId: string;
  internalIds: string[];
  details: string;
  actorId?: string | null;
  actorEmail?: string | null;
  extra?: Record<string, unknown>;
}) {
  const ids = [...new Set(input.internalIds.filter(Boolean))];
  return {
    action: input.action,
    actor_id: input.actorId ?? null,
    actor_email: input.actorEmail ?? null,
    route: SECURITY_AUDIT_ROUTE,
    target: input.correlationId,
    details: input.details,
    payload: {
      correlation_id: input.correlationId,
      internal_ids: ids,
      internal_ids_count: ids.length,
      ...(input.extra ?? {}),
    } as Record<string, unknown>,
  };
}

export function normalizeAuditRows(
  rows: SecurityAuditRawRow[] | null | undefined,
): SecurityAuditEntry[] {
  return (rows ?? []).map((r, idx) => {
    const payload = (r.payload ?? {}) as Record<string, unknown>;
    const ids = Array.isArray(payload.internal_ids)
      ? (payload.internal_ids as unknown[]).map((v) => String(v)).filter(Boolean)
      : [];
    return {
      id: str(r.id) || `row-${idx}`,
      created_at: str(r.created_at),
      action: str(r.action),
      actor: str(r.actor_email) || str(r.actor_id) || "—",
      correlation_id: str(payload.correlation_id) || str(r.target),
      internal_ids: ids,
      details: str(r.details),
    };
  });
}

/** Filtra a trilha por internal_ids, ação e intervalo de datas. */
export function filterAuditEntries(
  entries: SecurityAuditEntry[],
  opts: {
    internalIds?: string[];
    action?: string | null;
    from?: string | null;
    to?: string | null;
    correlationId?: string | null;
  } = {},
): SecurityAuditEntry[] {
  const ids = new Set((opts.internalIds ?? []).filter(Boolean));
  return entries.filter((e) => {
    if (ids.size && !e.internal_ids.some((i) => ids.has(i))) return false;
    if (opts.action && opts.action !== "all" && e.action !== opts.action) return false;
    if (opts.correlationId && !e.correlation_id.includes(opts.correlationId)) return false;
    if (opts.from && e.created_at && e.created_at < opts.from) return false;
    if (opts.to && e.created_at && e.created_at > opts.to) return false;
    return true;
  });
}

const HEADERS = ["created_at", "action", "actor", "correlation_id", "internal_ids", "details"] as const;

function cell(value: string): string {
  let s = value ?? "";
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildAuditCsv(entries: SecurityAuditEntry[]): string {
  const head = HEADERS.join(",");
  const body = entries
    .map((e) =>
      HEADERS.map((h) =>
        cell(h === "internal_ids" ? e.internal_ids.join(" ") : String(e[h] ?? "")),
      ).join(","),
    )
    .join("\n");
  return `${head}\n${body}${body ? "\n" : ""}`;
}

export function buildAuditJson(input: {
  entries: SecurityAuditEntry[];
  filter?: string[];
  correlationId?: string | null;
  generatedAt?: string;
}) {
  return {
    generated_at: input.generatedAt ?? new Date().toISOString(),
    correlation_id: input.correlationId ?? null,
    internal_ids_filter: input.filter ?? [],
    total: input.entries.length,
    entries: input.entries,
  };
}

export function auditFilename(ext: "csv" | "json", now = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `security-audit-trail-${stamp}.${ext}`;
}
