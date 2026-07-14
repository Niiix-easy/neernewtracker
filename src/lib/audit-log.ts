/**
 * Log de auditoria client-side (localStorage).
 *
 * Registra ações administrativas relevantes — hoje apenas alteração de
 * role em /admin/usuarios. Quando o Cloud for ativado, isso migra para
 * uma tabela `audit_log` com RLS `has_role(auth.uid(), 'admin')`.
 */
const KEY = "neertracker.audit.log";
const MAX_ENTRIES = 500;

export type AuditAction = "role_change" | "user_created" | "user_deleted";

export type AuditEntry = {
  id: string;
  action: AuditAction;
  actorId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  targetId: string | null;
  targetName: string | null;
  targetEmail: string | null;
  before?: string | null;
  after?: string | null;
  createdAt: string;
};

function readAll(): AuditEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as AuditEntry[]) : [];
  } catch {
    return [];
  }
}

function writeAll(entries: AuditEntry[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
}

export function appendAudit(entry: Omit<AuditEntry, "id" | "createdAt">): AuditEntry {
  const record: AuditEntry = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    ...entry,
  };
  const next = [record, ...readAll()];
  writeAll(next);
  return record;
}

export function listAudit(): AuditEntry[] {
  return readAll();
}

export function clearAudit() {
  writeAll([]);
}
