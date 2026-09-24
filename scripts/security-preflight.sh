#!/usr/bin/env bash
# Preflight — falha cedo com mensagem clara se secrets obrigatórios estiverem
# ausentes antes de qualquer teste real rodar. Usado pelo job
# security-findings-regression e pelas execuções live de Stripe.
set -euo pipefail

MODE="${1:-regression}"  # regression | live | full
declare -a MISSING=()
declare -a WARN=()

check_required() {
  local name="$1"
  if [ -z "${!name:-}" ]; then MISSING+=("$name"); fi
}
check_optional() {
  local name="$1"
  if [ -z "${!name:-}" ]; then WARN+=("$name"); fi
}

case "$MODE" in
  regression)
    check_required SUPABASE_DB_HOST
    check_required SUPABASE_DB_PORT
    check_required SUPABASE_DB_USER
    check_required SUPABASE_DB_PASSWORD
    check_required SUPABASE_DB_NAME
    check_optional SECURITY_SLACK_WEBHOOK_URL
    ;;
  live)
    check_required STRIPE_LIVE_API_KEY
    check_required STRIPE_LIVE_WEBHOOK_SECRET
    check_required SUPABASE_URL
    check_required SUPABASE_ANON_KEY
    check_optional SECURITY_SLACK_WEBHOOK_URL
    ;;
  full)
    check_required SUPABASE_DB_HOST
    check_required SUPABASE_DB_PASSWORD
    check_required STRIPE_LIVE_API_KEY
    check_required STRIPE_LIVE_WEBHOOK_SECRET
    check_required SECURITY_SLACK_WEBHOOK_URL
    ;;
  *)
    echo "❌ modo inválido: $MODE (use regression|live|full)"; exit 2 ;;
esac

echo "🔎 Preflight ($MODE)"
if [ ${#MISSING[@]} -gt 0 ]; then
  {
    echo "### ❌ Preflight falhou — secrets obrigatórios ausentes ($MODE)"
    echo
    for s in "${MISSING[@]}"; do echo "- \`$s\`"; done
    echo
    echo "Configure em **Repo settings → Secrets and variables → Actions** antes de reexecutar."
  } | tee -a "${GITHUB_STEP_SUMMARY:-/dev/stderr}"
  exit 1
fi

if [ ${#WARN[@]} -gt 0 ]; then
  {
    echo "### ⚠️ Preflight — secrets opcionais ausentes"
    for s in "${WARN[@]}"; do echo "- \`$s\` (feature degradada, não bloqueia)"; done
  } | tee -a "${GITHUB_STEP_SUMMARY:-/dev/stderr}"
fi

echo "✅ Preflight OK ($MODE)"
