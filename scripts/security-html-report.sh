#!/usr/bin/env bash
# Gera relatório HTML consolidado do security-findings-regression.
# Uso: security-html-report.sh <artifacts_dir>
# Env opcional: FILTER_IDS="a,b,c"  -> destaca seção filtrada
set -euo pipefail

DIR="${1:-artifacts}"
OUT_HTML="${DIR}/security-report.html"
mkdir -p "$DIR"

DIFF_MD="${DIR}/policies-diff.md"
SUMMARY_MD="${DIR}/summary.md"
LOG_FILE="${DIR}/regression.log"
HEALTH_MD="${DIR}/backend-health.md"
SCANNER_MD="${DIR}/scanner-report.md"
SEV_MD="${DIR}/policies-severity-changes.md"

read_file() { [ -f "$1" ] && cat "$1" || echo "_(sem dados)_"; }

esc() {
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import html,sys;print(html.escape(sys.stdin.read()))'
  else
    sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
  fi
}

GENERATED_AT="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
SUMMARY="$(read_file "$SUMMARY_MD" | esc)"
DIFF="$(read_file "$DIFF_MD" | esc)"
HEALTH="$(read_file "$HEALTH_MD" | esc)"
SCANNER="$(read_file "$SCANNER_MD" | esc)"
SEV_SECTION="$(read_file "$SEV_MD" | esc)"
LOG_TAIL="$( { [ -f "$LOG_FILE" ] && tail -n 200 "$LOG_FILE" || echo "(sem log)"; } | esc)"

# ── Seção destacada por internal_ids (workflow_dispatch.inputs) ─────
FILTER_HTML=""
if [ -n "${FILTER_IDS:-}" ]; then
  FILTER_HTML="<section class=\"filter-highlight\"><h2>🎯 Investigação filtrada</h2><p>Filtro ativo: <code>${FILTER_IDS}</code></p>"
  IFS=',' read -ra IDS <<< "$FILTER_IDS"
  for id in "${IDS[@]}"; do
    id_trim="$(echo "$id" | xargs)"
    [ -z "$id_trim" ] && continue
    snippet="$( { [ -f "$LOG_FILE" ] && grep -n -C 3 "$id_trim" "$LOG_FILE" || echo "(sem ocorrências no log)"; } | esc)"
    FILTER_HTML+="<h3><code>${id_trim}</code></h3><pre>${snippet}</pre>"
  done
  FILTER_HTML+="</section>"
fi

cat > "$OUT_HTML" <<HTML
<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Security regression report — ${GENERATED_AT}</title>
<style>
  body{font-family:-apple-system,Segoe UI,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#111;line-height:1.5}
  h1,h2{border-bottom:1px solid #ddd;padding-bottom:.25rem}
  pre{background:#0b1021;color:#e6edf3;padding:1rem;border-radius:6px;overflow:auto;font-size:12px;white-space:pre-wrap}
  .filter-highlight{background:#fff8dc;border:2px solid #f0c000;padding:1rem;border-radius:8px;margin:1.5rem 0}
  .filter-highlight h2{border:0}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:1rem}
  section{margin:1.5rem 0}
  code{background:#f2f2f2;padding:.1rem .3rem;border-radius:3px}
</style></head><body>
<h1>🔒 Security findings regression</h1>
<p><em>Gerado em: ${GENERATED_AT}</em></p>
${FILTER_HTML}
<section><h2>Resumo por severidade</h2><pre>${SUMMARY}</pre></section>
<section><h2>Mudanças de severidade (policies)</h2><pre>${SEV_SECTION}</pre></section>
<section><h2>Diff de policies (schedule semanal)</h2><pre>${DIFF}</pre></section>
<div class="grid">
  <section><h2>Backend health</h2><pre>${HEALTH}</pre></section>
  <section><h2>Scanner report</h2><pre>${SCANNER}</pre></section>
</div>
<section><h2>Trecho de vitest (regression.log)</h2><pre>${LOG_TAIL}</pre></section>
</body></html>
HTML

echo "✅ HTML report em $OUT_HTML"
