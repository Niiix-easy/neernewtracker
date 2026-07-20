#!/usr/bin/env bash
# Detecta quando uma policy/pattern mudou de severidade ao longo do tempo.
# Compara o snapshot atual com o baseline e mapeia cada pattern conhecido
# para uma severidade esperada. Se um pattern esperado como "high" começar
# a aparecer como "critical" (ou desaparecer), emite alerta.
#
# Uso: security-severity-diff.sh <baseline.txt> <current.txt> <out.md>
set -euo pipefail
BASELINE="${1:-artifacts/policies-baseline.txt}"
CURRENT="${2:-artifacts/policies-current.txt}"
OUT="${3:-artifacts/policies-severity-changes.md}"

# pattern|severidade_esperada|internal_id
MAP=(
  "admin_cron_.*authenticated|critical|SUPA_authenticated_security_definer_function_executable"
  "admin_cron_.*anon|critical|SUPA_authenticated_security_definer_function_executable"
  "pwa_settings.*SELECT.*anon|high|pwa_settings_public_select"
  "lgpd_requests.*UPDATE|high|lgpd_requests_no_update_delete"
  "lgpd_requests.*DELETE|high|lgpd_requests_no_update_delete"
  "lgpd-exports|critical|lgpd_exports_bucket_incomplete_policies"
)

{
  echo "# Detecção de mudança de severidade"
  echo "_Gerado: $(date -u +'%Y-%m-%dT%H:%M:%SZ')_"
  echo
  if [ ! -f "$BASELINE" ] || [ ! -f "$CURRENT" ]; then
    echo "_(sem baseline suficiente para comparar)_"
    exit 0
  fi

  changes=0
  echo "| internal_id | Pattern | Severidade esperada | Antes | Agora | Δ |"
  echo "| --- | --- | --- | --- | --- | --- |"
  for entry in "${MAP[@]}"; do
    pattern="$(echo "$entry" | cut -d'|' -f1)"
    sev="$(echo "$entry" | cut -d'|' -f2)"
    iid="$(echo "$entry" | cut -d'|' -f3)"
    before="$(grep -Ec "$pattern" "$BASELINE" || true)"
    after="$(grep -Ec "$pattern" "$CURRENT"  || true)"
    delta="="
    if [ "$before" != "$after" ]; then
      changes=$((changes+1))
      if [ "$after" -gt "$before" ]; then delta="⬆️ ESCALOU"; else delta="⬇️ reduziu"; fi
    fi
    echo "| \`$iid\` | \`$pattern\` | **$sev** | $before | $after | $delta |"
  done
  echo
  if [ "$changes" -gt 0 ]; then
    echo "⚠️ **$changes pattern(s) mudaram de intensidade** — revise o impacto do achado."
  else
    echo "✅ Nenhuma mudança de intensidade detectada."
  fi
} > "$OUT"

echo "✅ Severity diff em $OUT"
