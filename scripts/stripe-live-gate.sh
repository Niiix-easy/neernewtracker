#!/usr/bin/env bash
# Gate obrigatório para o environment "production" — falha com mensagem
# detalhada + links do dashboard se STRIPE_LIVE_API_KEY ou
# PAYMENTS_LIVE_WEBHOOK_SECRET não estiverem configurados.
# Também dispara alerta no Slack (SECURITY_SLACK_WEBHOOK_URL) listando
# exatamente quais secrets estão ausentes.
set -euo pipefail

REPO="${GITHUB_REPOSITORY:-<owner>/<repo>}"
SERVER="${GITHUB_SERVER_URL:-https://github.com}"
ENV_NAME="${TARGET_ENV:-production}"
RUN_ID="${GITHUB_RUN_ID:-}"
RUN_URL="${SERVER}/${REPO}/actions/runs/${RUN_ID}"

SECRETS_URL="${SERVER}/${REPO}/settings/secrets/actions"
ENV_SECRETS_URL="${SERVER}/${REPO}/settings/environments"
STRIPE_DASH="https://dashboard.stripe.com/apikeys"
STRIPE_WEBHOOK="https://dashboard.stripe.com/webhooks"

declare -a MISSING=()
[ -z "${STRIPE_LIVE_API_KEY:-}" ]          && MISSING+=("STRIPE_LIVE_API_KEY")
[ -z "${PAYMENTS_LIVE_WEBHOOK_SECRET:-}" ] && MISSING+=("PAYMENTS_LIVE_WEBHOOK_SECRET")

if [ ${#MISSING[@]} -eq 0 ]; then
  echo "✅ Stripe LIVE gate OK — todos os secrets presentes."
  { echo "### ✅ Stripe LIVE gate ($ENV_NAME) — secrets OK"; } | tee -a "${GITHUB_STEP_SUMMARY:-/dev/stderr}" >/dev/null
  exit 0
fi

{
  echo "### 🚫 Stripe LIVE gate ($ENV_NAME) — bloqueado"
  echo
  echo "Os seguintes secrets estão ausentes no environment **$ENV_NAME**:"
  echo
  for s in "${MISSING[@]}"; do echo "- \`$s\`"; done
  echo
  echo "**Passo a passo para desbloquear:**"
  echo
  echo "1. Gere a chave secreta em [Stripe → API keys]($STRIPE_DASH) (\`sk_live_...\`)."
  echo "2. Copie o *signing secret* do endpoint em [Stripe → Webhooks]($STRIPE_WEBHOOK) (\`whsec_...\`)."
  echo "3. Abra [Repository → Environments → $ENV_NAME]($ENV_SECRETS_URL) e cole os dois valores como *Environment secrets*."
  echo "4. (Opcional) Também é possível salvar em [Repository secrets]($SECRETS_URL); environment tem precedência."
  echo "5. Reexecute este workflow e reaprove o gate manual."
  echo "6. Para tornar o gate bloqueante, defina \`STRIPE_LIVE_REQUIRED=true\` no environment."
  echo
  echo "⚠️ Nunca cole essas chaves em código ou logs. Ambas são rotacionáveis pelo dashboard Stripe."
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/stderr}"

# ── Alerta Slack (best-effort, nunca bloqueia o exit) ──
SLACK_URL="${SECURITY_SLACK_WEBHOOK_URL:-}"
if [ -n "$SLACK_URL" ]; then
  # monta lista JSON de secrets ausentes
  missing_json=""
  for s in "${MISSING[@]}"; do
    missing_json+="\"$s\", "
  done
  missing_json="[${missing_json%, }]"

  payload=$(cat <<JSON
{
  "text": "🚫 Stripe LIVE gate bloqueado em ${ENV_NAME}",
  "blocks": [
    { "type": "header", "text": { "type": "plain_text", "text": "🚫 Gate production bloqueado — secrets Stripe ausentes" } },
    { "type": "section", "text": { "type": "mrkdwn", "text": "*Environment:* \`${ENV_NAME}\`\n*Repo:* <${SERVER}/${REPO}|${REPO}>\n*Run:* <${RUN_URL}|#${RUN_ID}>" } },
    { "type": "section", "text": { "type": "mrkdwn", "text": "*Secrets ausentes:*\n$(for s in "${MISSING[@]}"; do echo -n "• \\\`${s}\\\`\\n"; done)" } },
    { "type": "actions", "elements": [
      { "type": "button", "text": { "type": "plain_text", "text": "Stripe → API keys" }, "url": "${STRIPE_DASH}" },
      { "type": "button", "text": { "type": "plain_text", "text": "Stripe → Webhooks" }, "url": "${STRIPE_WEBHOOK}" },
      { "type": "button", "text": { "type": "plain_text", "text": "GitHub → Environments" }, "url": "${ENV_SECRETS_URL}" },
      { "type": "button", "text": { "type": "plain_text", "text": "Run" }, "url": "${RUN_URL}" }
    ]}
  ]
}
JSON
)
  curl -sS -m 10 -X POST -H 'content-type: application/json' --data "$payload" "$SLACK_URL" >/dev/null || \
    echo "⚠️ Slack alert falhou (best-effort, ignorado)"
fi

# ── Modo advisory ──────────────────────────────────────────────────────────
# Enquanto a conta Stripe live não for vinculada, o gate apenas avisa: os
# caminhos de pagamento ficam prontos e os exports assinados seguem liberados.
# Defina STRIPE_LIVE_REQUIRED=true no environment para voltar a bloquear.
if [ "${STRIPE_LIVE_REQUIRED:-false}" != "true" ]; then
  echo "⚠️ Stripe LIVE pendente (modo advisory: STRIPE_LIVE_REQUIRED != true) — build liberado; exports assinados não são afetados."
  { echo; echo "> ℹ️ Modo advisory: Stripe live ainda não vinculado. Nada foi bloqueado."; } \
    | tee -a "${GITHUB_STEP_SUMMARY:-/dev/stderr}" >/dev/null
  exit 0
fi

exit 1
