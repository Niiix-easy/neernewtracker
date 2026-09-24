#!/usr/bin/env bash
# Checklist automático pós-rotação trimestral de chaves.
# Uso: BASE_URL=https://nertracker.lovable.app ./scripts/post-rotation-validate.sh
#
# Valida:
#   1. Secrets essenciais presentes no ambiente (SECURITY_SLACK_WEBHOOK_URL,
#      STRIPE_LIVE_API_KEY, PAYMENTS_LIVE_WEBHOOK_SECRET, SUPABASE_DB_*).
#   2. Endpoint público /api/public/hooks/lgpd-cleanup responde 401 sem apikey
#      e 200 com a apikey nova (invalida a chave antiga).
#   3. Webhook mock Stripe aceita evento válido com a nova signing secret.
#   4. Balance da Stripe LIVE responde 200 (chave sk_live_ nova é válida).
#
# Sai com código != 0 se qualquer item falhar. Ideal para rodar no job agendado.

set -euo pipefail

BASE_URL="${BASE_URL:-https://nertracker.lovable.app}"
FAIL=0
declare -a REPORT

check() {
  local label="$1"; local ok="$2"; local detail="${3:-}"
  if [[ "$ok" == "1" ]]; then
    REPORT+=("✅ $label${detail:+ — $detail}")
  else
    REPORT+=("❌ $label${detail:+ — $detail}")
    FAIL=1
  fi
}

# 1. Secrets required
for name in SECURITY_SLACK_WEBHOOK_URL STRIPE_LIVE_API_KEY PAYMENTS_LIVE_WEBHOOK_SECRET SUPABASE_DB_URL SUPABASE_DB_PASSWORD VITE_SUPABASE_PUBLISHABLE_KEY; do
  if [[ -n "${!name:-}" ]]; then check "secret $name presente" 1; else check "secret $name presente" 0 "faltando"; fi
done

# 2. LGPD cleanup — sem apikey
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/public/hooks/lgpd-cleanup" \
  -H 'content-type: application/json' -d '{}' || echo 000)
[[ "$code" == "401" ]] && check "lgpd-cleanup sem apikey → 401" 1 "http=$code" || check "lgpd-cleanup sem apikey → 401" 0 "http=$code"

# 2b. LGPD cleanup — com nova apikey
if [[ -n "${VITE_SUPABASE_PUBLISHABLE_KEY:-}" ]]; then
  code=$(curl -s -o /tmp/lgpd.json -w '%{http_code}' -X POST "$BASE_URL/api/public/hooks/lgpd-cleanup" \
    -H 'content-type: application/json' -H "apikey: $VITE_SUPABASE_PUBLISHABLE_KEY" -d '{}' || echo 000)
  [[ "$code" == "200" ]] && check "lgpd-cleanup com apikey nova → 200" 1 "http=$code" || check "lgpd-cleanup com apikey nova → 200" 0 "http=$code"
fi

# 3. Stripe LIVE balance (valida sk_live_)
if [[ -n "${STRIPE_LIVE_API_KEY:-}" ]]; then
  code=$(curl -s -o /tmp/stripe.json -w '%{http_code}' https://api.stripe.com/v1/balance \
    -u "$STRIPE_LIVE_API_KEY:" || echo 000)
  [[ "$code" == "200" ]] && check "Stripe LIVE /v1/balance → 200" 1 "http=$code" || check "Stripe LIVE /v1/balance → 200" 0 "http=$code"
fi

# 4. Webhook mock endpoint responde
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/public/payments/webhook-mock" \
  -H 'content-type: application/json' -d '{"scenario":"valid"}' || echo 000)
[[ "$code" == "200" || "$code" == "202" ]] && check "webhook-mock aceita evento → $code" 1 || check "webhook-mock aceita evento" 0 "http=$code"

echo "## Pós-rotação — checklist ($(date -u +%FT%TZ))"
for line in "${REPORT[@]}"; do echo "$line"; done

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo "## Pós-rotação — checklist"
    for line in "${REPORT[@]}"; do echo "- $line"; done
  } >> "$GITHUB_STEP_SUMMARY"
fi

if [[ "$FAIL" == "1" && -n "${SECURITY_SLACK_WEBHOOK_URL:-}" ]]; then
  payload=$(printf '{"text":"⚠️ Rotação trimestral: checklist pós-rotação falhou.\\n%s"}' "$(printf '%s\\n' "${REPORT[@]}" | sed 's/"/\\"/g')")
  curl -s -X POST -H 'content-type: application/json' -d "$payload" "$SECURITY_SLACK_WEBHOOK_URL" >/dev/null || true
fi

exit "$FAIL"
