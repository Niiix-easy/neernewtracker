/**
 * MÓDULO INDEPENDENTE — Relatório das correções de segurança aplicadas
 * (antes/depois) com internal_ids, severidades e motivos.
 *
 * Lógica pura: registro imutável das correções + geração de CSV/JSON para
 * download em /admin/security-exceptions.
 */

export type SecurityFixEntry = {
  internal_id: string;
  scanner_name: string;
  title: string;
  before_status: string;
  after_status: string;
  before_severity: string;
  after_severity: string;
  applied_at: string;
  reason: string;
  change_summary: string;
};

/** Correções aplicadas na rodada de endurecimento de RLS/grants. */
export const SECURITY_FIXES: SecurityFixEntry[] = [
  {
    internal_id: "SUPA_anon_security_definer_function_executable",
    scanner_name: "supabase",
    title: "Público podia executar função SECURITY DEFINER",
    before_status: "open",
    after_status: "fixed",
    before_severity: "warn",
    after_severity: "none",
    applied_at: "2026-07-30T22:51:00.000Z",
    reason:
      "public.ensure_account_owner_membership é usada apenas por gatilho; execução direta por anon/authenticated não é necessária.",
    change_summary:
      "REVOKE ALL ON FUNCTION public.ensure_account_owner_membership() FROM PUBLIC, anon, authenticated",
  },
  {
    internal_id: "account_members_insert_privilege_escalation",
    scanner_name: "supabase_lov",
    title: "Escalada de privilégio ao inserir membros da conta",
    before_status: "open",
    after_status: "fixed",
    before_severity: "warn",
    after_severity: "none",
    applied_at: "2026-07-30T22:51:00.000Z",
    reason:
      "A policy de INSERT não restringia o valor de role, permitindo que um admin concedesse 'owner' a si mesmo ou a terceiros.",
    change_summary:
      "Policies de INSERT/UPDATE em account_members recriadas com WITH CHECK: admins não podem atribuir o papel 'owner'.",
  },
  {
    internal_id: "marketplace_orders_customer_pii_admin_only_review",
    scanner_name: "supabase_lov",
    title: "Pedidos podiam ser associados a conexões de outra conta",
    before_status: "open",
    after_status: "fixed",
    before_severity: "warn",
    after_severity: "none",
    applied_at: "2026-07-30T22:51:00.000Z",
    reason:
      "O WITH CHECK validava apenas auth.uid() = user_id, sem verificar a posse de connection_id (PII de clientes cruzando contas).",
    change_summary:
      "Policy own_orders_all recriada exigindo EXISTS(marketplace_connections c WHERE c.id = connection_id AND c.user_id = user_id).",
  },
  {
    internal_id: "visitors_table_no_insert_policy_but_pii",
    scanner_name: "supabase_lov",
    title: "Tabela de visitantes com PII sem controle explícito de escrita",
    before_status: "open",
    after_status: "fixed",
    before_severity: "warn",
    after_severity: "none",
    applied_at: "2026-07-30T22:51:00.000Z",
    reason:
      "visitors guarda e-mail/telefone e dependia apenas de ausência de policies para bloquear escrita — comportamento implícito.",
    change_summary:
      "RLS reforçada, GRANTs de anon revogados e policies explícitas de INSERT/UPDATE/DELETE restritas a admin; escrita operacional só por service_role.",
  },
];

const HEADERS: Array<keyof SecurityFixEntry> = [
  "internal_id",
  "scanner_name",
  "title",
  "before_status",
  "after_status",
  "before_severity",
  "after_severity",
  "applied_at",
  "reason",
  "change_summary",
];

function cell(value: string): string {
  let s = value ?? "";
  // Neutraliza injeção de fórmula em Excel/Sheets (CWE-1236).
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildSecurityFixCsv(entries: SecurityFixEntry[] = SECURITY_FIXES): string {
  const body = entries.map((e) => HEADERS.map((h) => cell(String(e[h]))).join(",")).join("\n");
  return `${HEADERS.join(",")}\n${body}${body ? "\n" : ""}`;
}

export type SecurityFixJson = {
  generated_at: string;
  total: number;
  internal_ids: string[];
  severities: Array<{ internal_id: string; before: string; after: string }>;
  entries: SecurityFixEntry[];
};

export function buildSecurityFixJson(
  entries: SecurityFixEntry[] = SECURITY_FIXES,
  now: Date = new Date(),
): SecurityFixJson {
  return {
    generated_at: now.toISOString(),
    total: entries.length,
    internal_ids: entries.map((e) => e.internal_id),
    severities: entries.map((e) => ({
      internal_id: e.internal_id,
      before: e.before_severity,
      after: e.after_severity,
    })),
    entries,
  };
}

export function securityFixFilename(ext: "csv" | "json", now: Date = new Date()): string {
  return `security-fixes-${now.toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${ext}`;
}

/** Filtra o relatório por internal_ids (para a trilha por achado). */
export function filterFixes(ids: string[] | null | undefined): SecurityFixEntry[] {
  if (!ids || !ids.length) return SECURITY_FIXES;
  const set = new Set(ids);
  return SECURITY_FIXES.filter((e) => set.has(e.internal_id));
}
