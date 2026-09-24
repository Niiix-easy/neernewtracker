#!/usr/bin/env bash
# MÓDULO INDEPENDENTE (CI) — Regressão das policies/grants endurecidos.
#
# Cada verificação executa uma consulta que DEVE retornar zero linhas.
# Espelha src/lib/security-policy-invariants.ts (mesmos ids).
#
# Requer PG* no ambiente. Sem credenciais, avisa e sai com 0.
set -uo pipefail

fail=0
check() { # check <id> <descricao> <sql>
  local id="$1" desc="$2" sql="$3" out
  out=$(psql -tA -c "$sql" 2>&1)
  if [ -n "$out" ]; then
    echo "::error::[$id] $desc → $(echo "$out" | tr '\n' ' ')"
    fail=1
  else
    echo "✓ $id"
  fi
}

if [ -z "${PGHOST:-}" ]; then
  echo "::warning::PG* ausentes; regressão de policies ignorada."
  exit 0
fi

check "no_anon_security_definer" \
  "Nenhuma função SECURITY DEFINER de public pode ser executável por anon" \
  "SELECT p.proname FROM pg_proc p JOIN pg_roles r ON has_function_privilege(r.rolname, p.oid, 'EXECUTE') WHERE p.pronamespace='public'::regnamespace AND p.prosecdef AND r.rolname='anon';"

check "account_members_no_owner_escalation" \
  "INSERT/UPDATE de account_members devem bloquear atribuição de 'owner' por admins" \
  "SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='account_members' AND cmd IN ('INSERT','UPDATE') AND COALESCE(with_check,'') NOT LIKE '%owner%role%';"

check "marketplace_orders_connection_ownership" \
  "Escrita em marketplace_orders deve validar posse de connection_id" \
  "SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='marketplace_orders' AND with_check IS NOT NULL AND with_check NOT LIKE '%marketplace_connections%';"

check "visitors_admin_only_writes" \
  "visitors sem GRANT para anon e com policies de escrita admin-only" \
  "SELECT 'anon_grant' FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='visitors' AND grantee='anon'
   UNION ALL
   SELECT 'missing_policy' FROM (SELECT 1) x WHERE (SELECT COUNT(*) FROM pg_policies WHERE schemaname='public' AND tablename='visitors' AND cmd IN ('INSERT','UPDATE','DELETE') AND qual||COALESCE(with_check,'') LIKE '%has_role%') < 3;"

check "campaign_metrics_no_anon_read" \
  "campaign_metrics sem GRANT para anon e leitura restrita a admin" \
  "SELECT 'anon_grant' FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='campaign_metrics' AND grantee='anon'
   UNION ALL
   SELECT 'permissive_policy' FROM pg_policies WHERE schemaname='public' AND tablename='campaign_metrics' AND cmd IN ('SELECT','ALL') AND COALESCE(qual,'') NOT LIKE '%has_role%';"

check "promotional_windows_public_label_only" \
  "anon lê apenas colunas comerciais de promotional_free_windows" \
  "SELECT column_name FROM information_schema.column_privileges WHERE table_schema='public' AND table_name='promotional_free_windows' AND grantee='anon' AND privilege_type='SELECT' AND column_name NOT IN ('id','plan_slug','starts_at','ends_at','active','public_label')
   UNION ALL
   SELECT 'table_grant' FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='promotional_free_windows' AND grantee='anon' AND privilege_type='SELECT';"

check "visitor_telemetry_no_anon_reads" \
  "telemetria de visitantes sem acesso anon e sem policy permissiva" \
  "SELECT table_name FROM information_schema.role_table_grants WHERE table_schema='public' AND grantee='anon' AND table_name IN ('visitors','visitor_sessions','visitor_devices','visitor_identities','visitor_scores','visitor_fraud_state','fraud_signals')
   UNION ALL
   SELECT tablename FROM pg_policies WHERE schemaname='public' AND tablename IN ('visitors','visitor_sessions','visitor_devices','visitor_identities','visitor_scores','visitor_fraud_state','fraud_signals') AND cmd IN ('SELECT','ALL') AND COALESCE(qual,'') NOT LIKE '%has_role%' AND COALESCE(qual,'') NOT LIKE '%auth.uid()%';"

if [ "$fail" -ne 0 ]; then
  echo "✗ Regressão detectada nas policies endurecidas."
  exit 1
fi
echo "✓ Policies endurecidas intactas."
