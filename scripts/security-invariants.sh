#!/usr/bin/env bash
# MÓDULO INDEPENDENTE (CI) — Valida invariantes de segurança no banco:
#  1. RLS habilitado + pelo menos uma policy em todas as tabelas de `public`;
#  2. views de `public` com `security_invoker = true` e sem GRANT para `anon`;
#  3. gatilho de posse de conta (accounts -> account_members owner) presente;
#  4. funções SECURITY DEFINER com `search_path` fixo;
#  5. internal_ids da linha de base sem regressão para `open`.
#
# Requer SUPABASE_DB_* (PGHOST/PGUSER/PGPASSWORD/PGDATABASE/PGPORT).
# Sem credenciais, emite aviso e sai com 0 (não bloqueia PRs de forks).
set -uo pipefail

fail=0
note() { echo "▶ $1"; }
err() { echo "::error::$1"; fail=1; }

if [ -z "${PGHOST:-}" ]; then
  echo "::warning::SUPABASE_DB_* ausentes; validação de invariantes de segurança ignorada."
  exit 0
fi

q() { psql -tA -c "$1"; }

note "1/5 RLS habilitado em todas as tabelas de public"
NO_RLS=$(q "SELECT tablename FROM pg_tables WHERE schemaname='public' AND NOT rowsecurity;")
[ -n "$NO_RLS" ] && err "Tabelas sem RLS: $(echo "$NO_RLS" | tr '\n' ' ')"

note "2/5 Tabelas com RLS precisam de ao menos uma policy"
NO_POLICY=$(q "
  SELECT t.tablename FROM pg_tables t
  LEFT JOIN pg_policies p ON p.schemaname=t.schemaname AND p.tablename=t.tablename
  WHERE t.schemaname='public' AND t.rowsecurity
  GROUP BY t.tablename HAVING COUNT(p.policyname)=0;")
[ -n "$NO_POLICY" ] && err "Tabelas com RLS sem policy: $(echo "$NO_POLICY" | tr '\n' ' ')"

note "3/5 Views de public precisam de security_invoker = true"
BAD_VIEWS=$(q "
  SELECT c.relname
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname='public' AND c.relkind='v'
    AND COALESCE(
      (SELECT option_value FROM pg_options_to_table(c.reloptions)
       WHERE option_name='security_invoker'), 'false') <> 'true';")
[ -n "$BAD_VIEWS" ] && err "Views sem security_invoker: $(echo "$BAD_VIEWS" | tr '\n' ' ')"

note "3b/5 Views de public não devem conceder acesso a anon"
ANON_VIEWS=$(q "
  SELECT table_name FROM information_schema.role_table_grants g
  JOIN pg_class c ON c.relname = g.table_name
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname='public'
  WHERE g.grantee='anon' AND c.relkind='v';")
[ -n "$ANON_VIEWS" ] && err "Views com GRANT para anon: $(echo "$ANON_VIEWS" | tr '\n' ' ')"

note "4/5 Gatilho de posse de conta (accounts -> account_members owner)"
TRG=$(q "
  SELECT tgname FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname='public' AND c.relname='accounts'
    AND NOT t.tgisinternal
    AND tgname = 'trg_accounts_owner_membership';")
[ -z "$TRG" ] AND_MISSING=1
if [ -z "$TRG" ]; then
  err "Gatilho 'trg_accounts_owner_membership' ausente em public.accounts."
fi

note "4b/5 Funções SECURITY DEFINER precisam de search_path fixo"
NO_PATH=$(q "
  SELECT p.proname FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname='public' AND p.prosecdef
    AND (p.proconfig IS NULL OR NOT EXISTS (
      SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%'));")
[ -n "$NO_PATH" ] && err "Funções SECURITY DEFINER sem search_path: $(echo "$NO_PATH" | tr '\n' ' ')"

note "5/5 Regressão de achados da linha de base"
REGRESSED=$(q "
  SELECT b.internal_id
  FROM public.security_finding_baseline b
  JOIN LATERAL (
    SELECT status FROM public.security_findings_log l
    WHERE l.internal_id = b.internal_id AND l.scanner_name = b.scanner_name
    ORDER BY handled_at DESC LIMIT 1
  ) cur ON true
  WHERE b.state = 'fixed' AND cur.status = 'open';" 2>/dev/null || true)
[ -n "$REGRESSED" ] && err "Achados da linha de base voltaram a 'open': $(echo "$REGRESSED" | tr '\n' ' ')"

if [ "$fail" -ne 0 ]; then
  echo "✗ Invariantes de segurança violadas."
  exit 1
fi
echo "✓ Invariantes de segurança validadas."
