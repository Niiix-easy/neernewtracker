#!/usr/bin/env bash
# Gate obrigatório para o environment "production" — falha com mensagem
# detalhada + links do dashboard se STRIPE_LIVE_API_KEY ou
# PAYMENTS_LIVE_WEBHOOK_SECRET não estiverem configurados.
set -euo pipefail

REPO="${GITHUB_REPOSITORY:-<owner>/<repo>}"
SERVER="${GITHUB_SERVER_URL:-https://github.com}"
ENV_NAME="${TARGET_ENV:-production}"

SECRETS_URL="${SERVER}/${REPO}/settings/secrets/actions"
ENV_SECRETS_URL="${SERVER}/${REPO}/settings/environments"
STRIPE_DASH="https://dashboard.stripe.com/apikeys"
STRIPE_WEBHOOK="https://dashboard.stripe.com/webhooks"

declare -a MISSING=()
[ -z "${STRIPE_LIVE_API_KEY:-}" ]         && MISSING+=("STRIPE_LIVE_API_KEY")
[ -z "${PAYMENTS_LIVE_WEBHOOK_SECRET:-}" ] && MISSING+=("PAYMENTS_LIVE_WEBHOOK_SECRET")

if [ ${#MISSING[@]} -eq 0 ]; then
  echo "✅ Stripe LIVE gate OK — todos os secrets presentes."
  { echo "### ✅ Stripe LIVE gate ($ENV_NAME) — secrets OK"; } | tee -a "${GITHUB_STEP_SUMMARY:-/dev/stderr}" >/dev/null
  exit 0
fi

{
  echo "### 🚫 Stripe LIVE gate ($ENV_NAME) — bloqueado"
  echo
  echo "Os seguintes secrets estão ausentes no environment **$ENV_NAME** e são obrigatórios para rodar contra credenciais live:"
  echo
  for s in "${MISSING[@]}"; do echo "- \`$s\`"; done
  echo
  echo "**Passo a passo para desbloquear:**"
  echo
  echo "1. Gere a chave secreta em [Stripe → API keys]($STRIPE_DASH) (\`sk_live_...\`)."
  echo "2. Copie o *signing secret* do endpoint em [Stripe → Webhooks]($STRIPE_WEBHOOK) (\`whsec_...\`)."
  echo "3. Abra [Repository → Environments → $ENV_NAME]($ENV_SECRETS_URL) e cole os dois valores como *Environment secrets*."
  echo "4. (Opcional) Também é possível salvar em [Repository secrets]($SECRETS_URL), mas o environment tem precedência."
  echo "5. Reexecute este workflow e reaprove o gate manual."
  echo
  echo "⚠️ Nunca cole essas chaves em código ou logs. Ambas são rotacionáveis pelo dashboard Stripe."
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/stderr}"

exit 1
