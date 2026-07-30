/**
 * MÓDULO INDEPENDENTE — Invariantes de segurança das policies/grants
 * corrigidos, para uso em testes de regressão e no CI.
 *
 * Cada invariante traz a consulta SQL de verificação e o resultado esperado
 * (sempre "consulta deve retornar zero linhas"). O script
 * `scripts/security-policy-regression.sh` executa exatamente estas consultas.
 */

export type PolicyInvariant = {
  id: string;
  /** internal_id do achado de segurança que originou a regra. */
  finding: string;
  description: string;
  /** SQL que DEVE retornar zero linhas quando a proteção está intacta. */
  sql: string;
};

export const POLICY_INVARIANTS: PolicyInvariant[] = [
  {
    id: "no_anon_security_definer",
    finding: "SUPA_anon_security_definer_function_executable",
    description: "Nenhuma função SECURITY DEFINER de public pode ser executável por anon.",
    sql: `SELECT p.proname FROM pg_proc p JOIN pg_roles r ON has_function_privilege(r.rolname, p.oid, 'EXECUTE') WHERE p.pronamespace='public'::regnamespace AND p.prosecdef AND r.rolname='anon';`,
  },
  {
    id: "account_members_no_owner_escalation",
    finding: "account_members_insert_privilege_escalation",
    description:
      "As policies de INSERT e UPDATE de account_members precisam bloquear a atribuição do papel 'owner' por admins.",
    sql: `SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='account_members' AND cmd IN ('INSERT','UPDATE') AND COALESCE(with_check,'') NOT LIKE '%owner%role%';`,
  },
  {
    id: "marketplace_orders_connection_ownership",
    finding: "marketplace_orders_customer_pii_admin_only_review",
    description:
      "A policy de escrita de marketplace_orders precisa validar a posse de connection_id.",
    sql: `SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='marketplace_orders' AND with_check IS NOT NULL AND with_check NOT LIKE '%marketplace_connections%';`,
  },
  {
    id: "visitors_admin_only_writes",
    finding: "visitors_table_no_insert_policy_but_pii",
    description:
      "visitors não pode conceder acesso a anon e precisa de policies explícitas de escrita restritas a admin.",
    sql: `SELECT 'anon_grant' FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='visitors' AND grantee='anon'
UNION ALL
SELECT 'missing_policy' FROM (SELECT 1) x WHERE (SELECT COUNT(*) FROM pg_policies WHERE schemaname='public' AND tablename='visitors' AND cmd IN ('INSERT','UPDATE','DELETE') AND qual||COALESCE(with_check,'') LIKE '%has_role%') < 3;`,
  },
];

export function invariantIds(): string[] {
  return POLICY_INVARIANTS.map((i) => i.id);
}

export function invariantsForFinding(finding: string): PolicyInvariant[] {
  return POLICY_INVARIANTS.filter((i) => i.finding === finding);
}
