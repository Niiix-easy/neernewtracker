#!/usr/bin/env bash
# Gera um resumo textual dos 4 findings endurecidos consultando o Postgres
# diretamente. Usado pelo job security-findings-regression como artefato.
set -euo pipefail
OUT="${1:-scanner-report.md}"

run() { psql -tAX -c "$1" 2>&1 | sed 's/^/    /'; }

{
  echo "# Security findings regression report"
  echo "_Generated: $(date -u +'%Y-%m-%dT%H:%M:%SZ')_"
  echo
  echo "## SUPA_authenticated_security_definer_function_executable"
  echo "SECURITY DEFINER admin_cron_* EXECUTE grants (deve ser vazio para authenticated/anon):"
  run "SELECT p.proname, r.rolname FROM pg_proc p JOIN pg_roles r ON has_function_privilege(r.rolname, p.oid, 'EXECUTE') WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('admin_cron_health','admin_cron_recent_runs') AND r.rolname IN ('anon','authenticated');"
  echo
  echo "## pwa_settings_public_select"
  echo "Policies em pwa_settings:"
  run "SELECT policyname, cmd, roles::text FROM pg_policies WHERE tablename='pwa_settings' ORDER BY cmd;"
  echo "GRANTs table-level:"
  run "SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='pwa_settings' AND grantee IN ('anon','authenticated','service_role');"
  echo
  echo "## lgpd_requests_no_update_delete"
  echo "Policies UPDATE/DELETE em lgpd_requests:"
  run "SELECT policyname, cmd, roles::text FROM pg_policies WHERE tablename='lgpd_requests' AND cmd IN ('UPDATE','DELETE');"
  echo "Trigger de auditoria:"
  run "SELECT tgname, tgtype FROM pg_trigger WHERE tgname='trg_audit_lgpd_requests' AND NOT tgisinternal;"
  echo
  echo "## lgpd_exports_bucket_incomplete_policies"
  echo "Policies em storage.objects referenciando lgpd-exports:"
  run "SELECT policyname, cmd, roles::text FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND (qual ILIKE '%lgpd-exports%' OR with_check ILIKE '%lgpd-exports%') ORDER BY cmd;"
} | tee "$OUT"
