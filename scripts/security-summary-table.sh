#!/usr/bin/env bash
# Emite (stdout) uma tabela Markdown com status/severidade/contagem de falhas
# nos últimos N runs por internal_id, e um link para o HTML do diff.
# Uso: security-summary-table.sh <regression.log> <recurrence.json> [artifact_url]
set -euo pipefail
LOG="${1:-artifacts/regression.log}"
REC="${2:-artifacts/recurrence.json}"
ART="${3:-}"

declare -A SEV=(
  [SUPA_authenticated_security_definer_function_executable]=critical
  [lgpd_exports_bucket_incomplete_policies]=critical
  [lgpd_requests_no_update_delete]=high
  [pwa_settings_public_select]=high
)

get_count() {
  local id="$1"
  if [ -f "$REC" ] && command -v jq >/dev/null 2>&1; then
    jq -r --arg id "$id" '.counts[$id] // 0' "$REC"
  else
    echo 0
  fi
}

status_for() {
  local id="$1"
  if [ -f "$LOG" ] && grep -q "$id" "$LOG" && grep -Eiq "FAIL|✕|×" "$LOG"; then
    echo "❌ FAIL"
  else
    echo "✅ PASS"
  fi
}

echo "### 🔒 security-findings-regression — status por internal_id"
echo
echo "| internal_id | Severidade | Status | Falhas (últimos runs) |"
echo "| --- | --- | --- | --- |"
for id in "${!SEV[@]}"; do
  echo "| \`$id\` | **${SEV[$id]}** | $(status_for "$id") | $(get_count "$id") |"
done
echo
if [ -n "$ART" ]; then
  echo "📎 [security-report.html + policies-diff.md → baixar artifact]($ART)"
fi
