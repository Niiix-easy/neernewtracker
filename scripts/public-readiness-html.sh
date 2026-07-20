#!/usr/bin/env bash
# Gera versão HTML do relatório de prontidão para upload como artifact.
# Espera o mesmo conjunto de env vars usadas por public-readiness-report.sh.
set -euo pipefail

OUT="${1:-artifacts/public-readiness.html}"
mkdir -p "$(dirname "$OUT")"

declare -A CORE=(
  [SUPABASE_URL]="Backend Supabase|3"
  [SUPABASE_ANON_KEY]="Chave pública Supabase|3"
  [STRIPE_LIVE_API_KEY]="Stripe modo live|3"
  [PAYMENTS_LIVE_WEBHOOK_SECRET]="Webhook Stripe live|3"
)
declare -A OBS=(
  [SENTRY_DSN]="Sentry (telemetria)|1"
  [LOGTAIL_SOURCE_TOKEN]="Logtail (telemetria)|1"
  [SECURITY_SLACK_WEBHOOK_URL]="Slack (alertas)|1"
)
declare -A CI=(
  [SUPABASE_DB_HOST]="Regressão de segurança|2"
  [SUPABASE_DB_PASSWORD]="Regressão de segurança (auth)|2"
)

score=0; total=0; rows=""
row() {
  local name="$1" descw="$2"
  local desc="${descw%|*}"; local w="${descw##*|}"
  total=$((total + w))
  local status_html
  if [ -n "${!name:-}" ]; then
    score=$((score + w))
    status_html="<span style='color:#059669'>✅</span>"
  else
    status_html="<span style='color:#dc2626'>❌</span>"
  fi
  rows+="<tr><td>${status_html}</td><td><code>${name}</code></td><td>${desc}</td><td>${w}</td></tr>"
}

for k in "${!CORE[@]}"; do row "$k" "${CORE[$k]}"; done
for k in "${!OBS[@]}";  do row "$k" "${OBS[$k]}"; done
for k in "${!CI[@]}";   do row "$k" "${CI[$k]}"; done

pct=0; [ "$total" -gt 0 ] && pct=$(( score * 100 / total ))
run_url="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}"

cat > "$OUT" <<EOF
<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>NerTracker — Prontidão para teste público</title>
<style>
body{font-family:-apple-system,Segoe UI,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;color:#111}
table{border-collapse:collapse;width:100%;margin:1rem 0}
th,td{border:1px solid #e5e7eb;padding:.5rem .75rem;text-align:left}
th{background:#f3f4f6}
.bar{height:22px;background:#e5e7eb;border-radius:12px;overflow:hidden}
.fill{height:100%;background:linear-gradient(90deg,#10b981,#3b82f6);width:${pct}%}
.meta{color:#6b7280;font-size:.85rem}
h1{margin-bottom:.25rem}
</style></head><body>
<h1>🚦 Prontidão para teste público — ${pct}%</h1>
<p class="meta">Run: <a href="${run_url}">${run_url}</a> • Gerado em $(date -u +'%Y-%m-%dT%H:%M:%SZ')</p>
<div class="bar"><div class="fill"></div></div>
<p><strong>${score}/${total} pontos</strong></p>
<table>
  <thead><tr><th>Status</th><th>Secret</th><th>Descrição</th><th>Peso</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<h2>Checklist go-live</h2>
<ul>
  <li>STRIPE_LIVE_API_KEY + PAYMENTS_LIVE_WEBHOOK_SECRET configurados</li>
  <li>Webhook Stripe apontando para <code>/api/public/payments/webhook?env=live</code></li>
  <li><code>bun run test:e2e:stripe-live</code> passando com credenciais reais</li>
  <li>SECURITY_SLACK_WEBHOOK_URL configurado para alertas</li>
  <li>SENTRY_DSN ou LOGTAIL_SOURCE_TOKEN para telemetria SSE/webhook</li>
  <li>Gate manual <em>production</em> aprovado no workflow</li>
  <li><code>security-findings-regression</code> verde nos últimos 3 runs</li>
</ul>
</body></html>
EOF

# Emite pct em outputs do GitHub Actions se disponível
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "readiness_pct=${pct}" >> "$GITHUB_OUTPUT"
  echo "readiness_score=${score}" >> "$GITHUB_OUTPUT"
  echo "readiness_total=${total}" >> "$GITHUB_OUTPUT"
fi
echo "HTML report escrito em: $OUT (${pct}%)"
