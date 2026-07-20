/**
 * Log de auditoria para ações sensíveis do admin.
 *
 * Persistido em localStorage (chave `neertracker.admin.sensitive.log`)
 * até o Cloud armazenar em `public.admin_sensitive_audit`. Cobre:
 *   - reenvio de notificações (webhook/subscription)
 *   - exportações (CSV/JSON) contendo dados sensíveis
 *   - acessos a timeline de outro usuário via `?userId=` ou `?email=`
 *
 * Uso:
 *   logSensitiveAction({ action: "resend_notification", actor, target, details })
 */
const KEY = "neertracker.admin.sensitive.log";
const MAX = 1000;

export type SensitiveAction =
  | "resend_notification"
  | "export_csv"
  | "export_json"
  | "cross_user_access"
  | "manual_replay"
  | "plan_change";

export type SensitiveAuditEntry = {
  id: string;
  action: SensitiveAction;
  actorId: string | null;
  actorEmail: string | null;
  route: string;
  target?: string | null;
  details?: string | null;
  createdAt: string;
};

function readAll(): SensitiveAuditEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SensitiveAuditEntry[]) : [];
  } catch {
    return [];
  }
}

function writeAll(entries: SensitiveAuditEntry[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX)));
}

export function logSensitiveAction(
  entry: Omit<SensitiveAuditEntry, "id" | "createdAt">,
): SensitiveAuditEntry {
  const record: SensitiveAuditEntry = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    ...entry,
  };
  writeAll([record, ...readAll()]);
  return record;
}

export function listSensitiveAudit(): SensitiveAuditEntry[] {
  return readAll();
}

export function clearSensitiveAudit() {
  writeAll([]);
}
