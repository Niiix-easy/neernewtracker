#!/usr/bin/env bash
# Gera um dashboard HTML com o histórico dos percentuais do readiness report
# das últimas N execuções deste workflow. Consome os artifacts
# "public-readiness-<run_id>" via GitHub REST API (usando GITHUB_TOKEN).
set -euo pipefail

OUT="${1:-artifacts/readiness-trend.html}"
LIMIT="${READINESS_TREND_LIMIT:-25}"
mkdir -p "$(dirname "$OUT")"

REPO="${GITHUB_REPOSITORY:?}"
WF="${GITHUB_WORKFLOW:-Security}"
TOKEN="${GITHUB_TOKEN:?}"
API="https://api.github.com/repos/${REPO}"

echo "→ buscando últimas $LIMIT execuções concluídas de '$WF'"
runs_json="$(curl -sSf -H "Authorization: Bearer $TOKEN" \
  "$API/actions/workflows/$(basename "${GITHUB_WORKFLOW_REF:-security.yml}" | cut -d@ -f1)/runs?status=completed&per_page=$LIMIT" || echo '{}')"

# Fallback: lista todos os runs
if ! echo "$runs_json" | jq -e '.workflow_runs' >/dev/null 2>&1; then
  runs_json="$(curl -sSf -H "Authorization: Bearer $TOKEN" "$API/actions/runs?per_page=$LIMIT&status=completed")"
fi

rows_json="[]"
mapfile -t RUN_IDS < <(echo "$runs_json" | jq -r --arg wf "$WF" '.workflow_runs[] | select(.name==$wf) | .id' | head -n "$LIMIT")

for rid in "${RUN_IDS[@]}"; do
  arts="$(curl -sSf -H "Authorization: Bearer $TOKEN" "$API/actions/runs/$rid/artifacts" || echo '{}')"
  aid="$(echo "$arts" | jq -r --arg n "public-readiness-$rid" '.artifacts[]? | select(.name==$n) | .id' | head -n1)"
  [ -z "$aid" ] && continue
  tmp="$(mktemp -d)"
  curl -sSL -H "Authorization: Bearer $TOKEN" -o "$tmp/a.zip" \
    "$API/actions/artifacts/$aid/zip" || continue
  (cd "$tmp" && unzip -q a.zip) || continue
  html_file="$(find "$tmp" -name '*.html' | head -n1)"
  [ -z "$html_file" ] && continue
  pct="$(grep -oE 'data-readiness-pct="[0-9]+"' "$html_file" | head -n1 | grep -oE '[0-9]+' || true)"
  [ -z "$pct" ] && pct="$(grep -oE '[0-9]{1,3}%' "$html_file" | head -n1 | tr -d %)"
  [ -z "$pct" ] && continue
  created="$(echo "$runs_json" | jq -r --argjson id "$rid" '.workflow_runs[] | select(.id==$id) | .created_at')"
  rows_json="$(echo "$rows_json" | jq --argjson id "$rid" --arg at "$created" --argjson p "$pct" \
    '. + [{run_id:$id, created_at:$at, pct:$p}]')"
  rm -rf "$tmp"
done

# calcula tendência (variância + slope simples)
count=$(echo "$rows_json" | jq 'length')
avg=$(echo "$rows_json" | jq '[.[].pct] | add / (length|if .==0 then 1 else . end)')
min=$(echo "$rows_json" | jq '[.[].pct] | min // 0')
max=$(echo "$rows_json" | jq '[.[].pct] | max // 0')
last=$(echo "$rows_json" | jq '.[-1].pct // 0')
first=$(echo "$rows_json" | jq '.[0].pct // 0')
delta=$(( ${last%.*} - ${first%.*} ))

stability="estável"
[ "$delta" -gt 5 ] && stability="melhorando"
[ "$delta" -lt -5 ] && stability="degradando"

cat > "$OUT" <<HTML
<!doctype html><html lang="pt-br"><head><meta charset="utf-8">
<title>Readiness trend — últimos $count runs</title>
<style>
body{font:14px/1.5 -apple-system,Segoe UI,sans-serif;margin:2rem;color:#111;background:#f8fafc}
h1{font-size:1.4rem;margin:0 0 .25rem}
.kpi{display:flex;gap:1rem;margin:1rem 0}
.kpi div{background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:.75rem 1rem;flex:1}
.kpi b{font-size:1.5rem;display:block}
svg{background:#fff;border:1px solid #e2e8f0;border-radius:8px;width:100%;max-width:900px;height:280px}
table{border-collapse:collapse;margin-top:1rem;width:100%;max-width:900px;background:#fff;border-radius:8px;overflow:hidden;border:1px solid #e2e8f0}
th,td{padding:.5rem .75rem;border-bottom:1px solid #f1f5f9;text-align:left;font-size:13px}
th{background:#f1f5f9}
.badge{display:inline-block;padding:.15rem .5rem;border-radius:999px;font-size:12px;font-weight:600}
.up{background:#dcfce7;color:#166534}.down{background:#fee2e2;color:#991b1b}.flat{background:#e0f2fe;color:#075985}
</style></head><body>
<h1>📈 Readiness trend — últimos $count runs</h1>
<p>Tendência: <span class="badge $( [ "$stability" = "melhorando" ] && echo up || { [ "$stability" = "degradando" ] && echo down || echo flat; })">$stability ($( [ "$delta" -ge 0 ] && echo +)$delta pp)</span></p>
<div class="kpi">
  <div>último<b>${last}%</b></div>
  <div>média<b>${avg%.*}%</b></div>
  <div>mínimo<b>${min}%</b></div>
  <div>máximo<b>${max}%</b></div>
</div>
<svg viewBox="0 0 900 280" preserveAspectRatio="none" id="chart"></svg>
<table><thead><tr><th>#</th><th>Run</th><th>Data</th><th>Readiness</th></tr></thead><tbody>
$(echo "$rows_json" | jq -r 'to_entries[] | "<tr><td>\(.key+1)</td><td><a href=\"'"${GITHUB_SERVER_URL}/${REPO}"'/actions/runs/\(.value.run_id)\">\(.value.run_id)</a></td><td>\(.value.created_at)</td><td><b>\(.value.pct)%</b></td></tr>"')
</tbody></table>
<script>
const data = $rows_json;
const svg = document.getElementById('chart');
const W=900,H=280,P=30;
const n = data.length || 1;
const stepX = (W-2*P)/Math.max(n-1,1);
const pts = data.map((d,i)=>[P+i*stepX, H-P - (d.pct/100)*(H-2*P)]);
const path = pts.map((p,i)=> (i?'L':'M')+p[0]+','+p[1]).join(' ');
svg.innerHTML = \`
<line x1="\${P}" y1="\${H-P}" x2="\${W-P}" y2="\${H-P}" stroke="#cbd5e1"/>
<line x1="\${P}" y1="\${P}" x2="\${P}" y2="\${H-P}" stroke="#cbd5e1"/>
<path d="\${path}" fill="none" stroke="#2563eb" stroke-width="2"/>
\${pts.map((p,i)=>\`<circle cx="\${p[0]}" cy="\${p[1]}" r="4" fill="#2563eb"><title>\${data[i].pct}% — \${data[i].created_at}</title></circle>\`).join('')}
\${[0,25,50,75,100].map(v=>\`<text x="4" y="\${H-P-(v/100)*(H-2*P)+4}" font-size="10" fill="#64748b">\${v}%</text>\`).join('')}
\`;
</script>
</body></html>
HTML

echo "✓ readiness-trend gerado em $OUT ($count pontos)"
