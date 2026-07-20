#!/usr/bin/env bash
# Gera runbook HTML de troubleshooting do webhook Stripe (HMAC, correlation
# id, idempotência) e salva como artifact do workflow.
set -euo pipefail
OUT="${1:-artifacts/stripe-webhook-runbook.html}"
mkdir -p "$(dirname "$OUT")"
NOW="$(date -u +'%Y-%m-%d %H:%M UTC')"

cat > "$OUT" <<'HTML'
<!doctype html><html lang="pt-br"><head><meta charset="utf-8">
<title>Runbook — Stripe webhook (NerTracker)</title>
<style>
body{font:15px/1.6 -apple-system,Segoe UI,sans-serif;max-width:920px;margin:2rem auto;padding:0 1.25rem;color:#0f172a}
h1{border-bottom:2px solid #2563eb;padding-bottom:.5rem}
h2{margin-top:2rem;color:#1e3a8a}
h3{margin-top:1.25rem;color:#334155}
code,pre{background:#f1f5f9;border-radius:4px;padding:.15rem .35rem;font-family:ui-monospace,Menlo,monospace}
pre{padding:.75rem;overflow:auto}
.step{background:#fff;border-left:4px solid #2563eb;padding:.75rem 1rem;margin:.75rem 0;border-radius:0 6px 6px 0;box-shadow:0 1px 2px #0001}
.warn{border-left-color:#dc2626;background:#fef2f2}
.ok{border-left-color:#16a34a;background:#f0fdf4}
kbd{background:#111;color:#fff;border-radius:3px;padding:1px 5px;font-size:12px}
table{border-collapse:collapse;width:100%;margin:1rem 0}
th,td{border:1px solid #e2e8f0;padding:.5rem;text-align:left;font-size:13.5px}
th{background:#f8fafc}
</style></head><body>
<h1>🔧 Runbook — Stripe webhook</h1>
<p><em>Gerado em __GENERATED_AT__ • aplica-se aos endpoints <code>/api/public/payments/webhook</code> e <code>/api/public/payments/webhook-mock</code>.</em></p>

<h2>1. Fluxograma rápido</h2>
<ol>
  <li>Verifique <strong>correlation id</strong> no header <code>x-correlation-id</code> da resposta e no Slack.</li>
  <li>Cheque logs do backend com aquele <code>correlationId</code>.</li>
  <li>Se falha de assinatura → seção <a href="#hmac">HMAC</a>.</li>
  <li>Se duplicata inesperada → seção <a href="#idem">Idempotência</a>.</li>
  <li>Se 5xx persistente → escalar seguindo passo 6.</li>
</ol>

<h2 id="hmac">2. Validação HMAC</h2>
<div class="step">
  <p><strong>Sintoma:</strong> resposta <code>400 Webhook error</code>, log <code>Invalid webhook signature</code>.</p>
  <p><strong>Causas comuns:</strong></p>
  <ul>
    <li><code>PAYMENTS_LIVE_WEBHOOK_SECRET</code> (ou <code>PAYMENTS_SANDBOX_WEBHOOK_SECRET</code>) desatualizado após rotação no Stripe.</li>
    <li>Endpoint chamado sem <code>?env=live</code> ou <code>?env=sandbox</code>.</li>
    <li>Proxy/CDN reescrevendo o body — a assinatura é sobre o body cru.</li>
  </ul>
  <p><strong>Ação:</strong></p>
  <ol>
    <li>Abra <a href="https://dashboard.stripe.com/webhooks">Stripe → Webhooks</a>, copie o <code>Signing secret</code> do endpoint.</li>
    <li>Atualize o secret no ambiente correto (Repository → Environments).</li>
    <li>Reenvie o evento com <kbd>Resend</kbd> no dashboard Stripe.</li>
  </ol>
</div>

<h2 id="corr">3. Correlation id</h2>
<div class="step ok">
  <p>Cada request gera um <code>correlationId</code> (prefixo <code>swh_real_</code> ou <code>swh_mock_</code>), devolvido no header
  <code>x-correlation-id</code> e propagado para:</p>
  <ul>
    <li>Slack (link "Ver run" e "Logs backend").</li>
    <li>GitHub Actions — anchor <code>#swh_...</code> no step summary.</li>
    <li>Supabase Edge Logs — filtro <code>?s=swh_...</code>.</li>
  </ul>
  <p>Sempre inclua o <code>correlationId</code> ao abrir incidente ou ticket.</p>
</div>

<h2 id="idem">4. Idempotência</h2>
<div class="step">
  <p>Antes de processar, o handler consulta <code>subscription_events</code> pelo <code>stripe_event_id</code>. Duplicatas retornam
  <code>200</code> com <code>{ duplicate: true }</code> e emitem alerta ♻️ no Slack.</p>
  <p><strong>Duplicatas legítimas:</strong> retries do Stripe após timeout do nosso endpoint (esperado).</p>
  <p><strong>Duplicatas suspeitas:</strong> mesmo <code>eventId</code> repetindo &gt; 3× em poucos minutos indica loop de retry causado por 5xx. Investigue os logs do <code>correlationId</code> original.</p>
  <p>Um monitor server-side (<code>duplicate-rate-monitor</code>) dispara alerta quando a taxa de <code>duplicate:true</code> ultrapassa o limite configurado nos últimos N eventos.</p>
</div>

<h2>5. Comandos úteis</h2>
<pre>
# Reenviar evento no Stripe
stripe events resend evt_XXXX --live

# Buscar correlation id nos logs Supabase (Edge Logs UI ou CLI)
supabase functions logs --project-ref &lt;ref&gt; --search swh_real_...

# Reproduzir localmente contra o mock (staging)
curl -X POST "$APP_URL/api/public/payments/webhook-mock?env=sandbox" \
  -H "x-mock-secret: $STRIPE_MOCK_SECRET" \
  -H "content-type: application/json" \
  -d '{"id":"evt_test","type":"customer.subscription.created","data":{"object":{...}}}'
</pre>

<h2>6. Escalonamento</h2>
<table>
<tr><th>Severidade</th><th>Critério</th><th>Ação</th></tr>
<tr><td>P1</td><td>&gt; 5% de eventos falhando em 15min</td><td>Slack #alerts + oncall + pausa webhook no Stripe</td></tr>
<tr><td>P2</td><td>Duplicatas &gt; limite configurado</td><td>Investigar loop; validar idempotência DB</td></tr>
<tr><td>P3</td><td>Falha esporádica</td><td>Registrar issue com correlationId</td></tr>
</table>

<h2>7. Checklist pós-incidente</h2>
<ul>
  <li>[ ] Root cause registrada com <code>correlationId</code>.</li>
  <li>[ ] Regression test adicionado em <code>e2e/webhook-contract.spec.ts</code> se aplicável.</li>
  <li>[ ] Runbook atualizado se surgiu novo caminho.</li>
</ul>
</body></html>
HTML

# injeta timestamp
sed -i "s|__GENERATED_AT__|$NOW|" "$OUT"
echo "✓ runbook gerado em $OUT"
