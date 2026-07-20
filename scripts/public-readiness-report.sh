#!/usr/bin/env bash
# Gera um relatório de prontidão para teste público no step summary do GitHub
# Actions. Faz checagem simples de dependências externas (secrets configurados)
# e emite porcentagem + checklist final.
set -euo pipefail

OUT="${1:-/dev/stdout}"

# Núcleo — bloqueadores para live
declare -A CORE=(
  [SUPABASE_URL]="Backend Supabase"
  [SUPABASE_ANON_KEY]="Chave pública Supabase"
  [STRIPE_LIVE_API_KEY]="Stripe modo live"
  [PAYMENTS_LIVE_WEBHOOK_SECRET]="Webhook Stripe live"
)
# Observabilidade / alertas (não bloqueia, mas conta na %)
declare -A OBS=(
  [SENTRY_DSN]="Sentry (telemetria)"
  [LOGTAIL_SOURCE_TOKEN]="Logtail (telemetria)"
  [SECURITY_SLACK_WEBHOOK_URL]="Slack (alertas)"
)
# Regressão / CI
declare -A CI=(
  [SUPABASE_DB_HOST]="Regressão de segurança"
  [SUPABASE_DB_PASSWORD]="Regressão de segurança (auth)"
)

score=0; total=0
render_row() {
  local name="$1" desc="$2" weight="$3"
  total=$((total + weight))
  if [ -n "${!name:-}" ]; then
    score=$((score + weight))
    echo "| ✅ | \`$name\` | $desc |"
  else
    echo "| ❌ | \`$name\` | $desc |"
  fi
}

{
  echo "## 🚦 Relatório de prontidão para teste público"
  echo
  echo "### Dependências externas"
  echo
  echo "| Status | Secret | Descrição |"
  echo "| --- | --- | --- |"
  for k in "${!CORE[@]}"; do render_row "$k" "${CORE[$k]}" 3; done
  for k in "${!OBS[@]}";  do render_row "$k" "${OBS[$k]}"  1; done
  for k in "${!CI[@]}";   do render_row "$k" "${CI[$k]}"   2; done
  echo

  pct=0
  [ "$total" -gt 0 ] && pct=$(( score * 100 / total ))
  echo "### Prontidão: **${pct}%** (${score}/${total} pontos)"
  echo

  echo "### Checklist final para go-live"
  cat <<'EOF'
- [ ] `STRIPE_LIVE_API_KEY` + `PAYMENTS_LIVE_WEBHOOK_SECRET` configurados
- [ ] Webhook Stripe registrado em `/api/public/payments/webhook?env=live`
- [ ] Executar `bun run test:e2e:stripe-live` com credenciais reais
- [ ] `SECURITY_SLACK_WEBHOOK_URL` configurado para alertas de regressão
- [ ] `SENTRY_DSN` ou `LOGTAIL_SOURCE_TOKEN` para telemetria SSE
- [ ] Aprovar manualmente o gate `production` no workflow de segurança
- [ ] Confirmar que `security-findings-regression` está verde nos últimos 3 runs
EOF
  echo
} > "$OUT"
