#!/usr/bin/env bash
# Mantém um histórico compacto de falhas por internal_id nos últimos MAX_RUNS.
# Uso: security-recurrence.sh <regression_log> <state_json> <run_id>
set -euo pipefail

LOG="${1:-artifacts/regression.log}"
STATE="${2:-artifacts/recurrence.json}"
RUN_ID="${3:-unknown}"
MAX_RUNS="${MAX_RUNS:-20}"

mkdir -p "$(dirname "$STATE")"
[ -f "$STATE" ] || echo '{"runs":[],"counts":{}}' > "$STATE"

if ! command -v jq >/dev/null 2>&1; then
  echo "jq indisponível — pulando atualização de recorrência" >&2
  exit 0
fi

IDS=("SUPA_authenticated_security_definer_function_executable" \
     "lgpd_exports_bucket_incomplete_policies" \
     "lgpd_requests_no_update_delete" \
     "pwa_settings_public_select")

FAILED=()
if [ -f "$LOG" ] && grep -Eiq "FAIL|✕|×" "$LOG"; then
  for id in "${IDS[@]}"; do
    if grep -q "$id" "$LOG"; then FAILED+=("$id"); fi
  done
fi

FAILED_JSON="$(printf '%s\n' "${FAILED[@]:-}" | jq -R . | jq -sc 'map(select(length>0))')"
TS="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"

TMP="$(mktemp)"
jq --arg run "$RUN_ID" --arg ts "$TS" --argjson failed "$FAILED_JSON" --argjson max "$MAX_RUNS" '
  .runs = ((.runs // []) + [{run: $run, ts: $ts, failed: $failed}])
        | (if length > $max then .[length-$max:] else . end)
  | .counts = (
      reduce .runs[] as $r ({};
        reduce ($r.failed // [])[] as $id (.; .[$id] = ((.[$id] // 0) + 1))
      )
    )
' "$STATE" > "$TMP" && mv "$TMP" "$STATE"

echo "✅ Recorrência atualizada em $STATE"
jq '.counts' "$STATE" || true
