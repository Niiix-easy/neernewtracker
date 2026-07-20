#!/usr/bin/env bash
# Diff do estado atual das policies/RLS/storage endurecidos contra o snapshot
# anterior (baseline). Usado no relatório semanal do security-findings-regression.
# Uso: scripts/security-policies-diff.sh <baseline.txt> <current.txt> <diff.md>
set -euo pipefail
BASELINE="${1:-artifacts/policies-baseline.txt}"
CURRENT="${2:-artifacts/policies-current.txt}"
DIFF_OUT="${3:-artifacts/policies-diff.md}"

snapshot() {
  local out="$1"
  {
    echo "### admin_cron_* EXECUTE grants"
    psql -tAX -c "SELECT p.proname||'|'||r.rolname FROM pg_proc p JOIN pg_roles r ON has_function_privilege(r.rolname,p.oid,'EXECUTE') WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('admin_cron_health','admin_cron_recent_runs') ORDER BY 1;"
    echo
    echo "### pwa_settings policies"
    psql -tAX -c "SELECT policyname||'|'||cmd||'|'||roles::text FROM pg_policies WHERE tablename='pwa_settings' ORDER BY 1;"
    echo
    echo "### pwa_settings grants"
    psql -tAX -c "SELECT grantee||'|'||privilege_type FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='pwa_settings' ORDER BY 1;"
    echo
    echo "### lgpd_requests UPDATE/DELETE policies"
    psql -tAX -c "SELECT policyname||'|'||cmd||'|'||roles::text FROM pg_policies WHERE tablename='lgpd_requests' AND cmd IN ('UPDATE','DELETE') ORDER BY 1;"
    echo
    echo "### storage.objects policies para lgpd-exports"
    psql -tAX -c "SELECT policyname||'|'||cmd||'|'||roles::text FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND (qual ILIKE '%lgpd-exports%' OR with_check ILIKE '%lgpd-exports%') ORDER BY 1;"
  } > "$out"
}

snapshot "$CURRENT"

{
  echo "# Diff semanal de policies (security-findings-regression)"
  echo "_Gerado: $(date -u +'%Y-%m-%dT%H:%M:%SZ')_"
  echo
  if [[ ! -f "$BASELINE" ]]; then
    echo "> Sem baseline anterior — snapshot atual armazenado como referência."
    echo
    echo "\`\`\`"
    cat "$CURRENT"
    echo "\`\`\`"
  else
    if diff -q "$BASELINE" "$CURRENT" >/dev/null; then
      echo "**Sem mudanças** desde a última execução ✅"
    else
      echo "**Mudanças detectadas** entre execuções:"
      echo
      echo "\`\`\`diff"
      diff -u "$BASELINE" "$CURRENT" || true
      echo "\`\`\`"
    fi
  fi
} > "$DIFF_OUT"
