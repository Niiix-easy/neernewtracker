#!/usr/bin/env bash
# Health-check pós-scanner: valida que endpoints críticos continuam
# respondendo corretamente após o hardening (RLS, storage LGPD, PWA manifest).
# Falha (exit != 0) se qualquer verificação obrigatória quebrar.
set -euo pipefail

BASE_URL="${E2E_BASE_URL:-https://nertracker.lovable.app}"
OUT="${1:-artifacts/backend-health.md}"
mkdir -p "$(dirname "$OUT")"

FAIL=0
echo "# Backend health check" > "$OUT"
echo "_Base URL: ${BASE_URL} — $(date -u +'%Y-%m-%dT%H:%M:%SZ')_" >> "$OUT"
echo >> "$OUT"

check() {
  local label="$1" url="$2" expect="$3"
  local code
  code=$(curl -s -o /tmp/health.body -w "%{http_code}" "$url" || echo "000")
  if [[ "$code" == "$expect" ]]; then
    echo "- ✅ ${label} → HTTP ${code}" >> "$OUT"
  else
    echo "- ❌ ${label} → HTTP ${code} (esperado ${expect})" >> "$OUT"
    echo "    \`\`\`" >> "$OUT"
    head -c 400 /tmp/health.body >> "$OUT" || true
    echo >> "$OUT"
    echo "    \`\`\`" >> "$OUT"
    FAIL=1
  fi
}

# PWA manifest público (deve responder 200 e conter name)
check "PWA manifest público" "${BASE_URL}/api/public/pwa-manifest" "200"
if ! grep -q '"name"' /tmp/health.body 2>/dev/null; then
  echo "- ❌ Manifest sem campo name" >> "$OUT"
  FAIL=1
fi

# RLS: leitura direta de pwa_settings via PostgREST anon DEVE ser negada.
if [[ -n "${SUPABASE_URL:-}" && -n "${SUPABASE_ANON_KEY:-}" ]]; then
  code=$(curl -s -o /tmp/health.body -w "%{http_code}" \
    -H "apikey: ${SUPABASE_ANON_KEY}" \
    -H "Authorization: Bearer ${SUPABASE_ANON_KEY}" \
    "${SUPABASE_URL}/rest/v1/pwa_settings?select=*") || true
  if [[ "$code" =~ ^40[0-9]$ || "$code" == "200" ]]; then
    if [[ "$code" == "200" ]] && grep -q '"name"' /tmp/health.body; then
      echo "- ❌ RLS pwa_settings: leitura anônima retornou linhas (esperado 0 ou 401)" >> "$OUT"
      FAIL=1
    else
      echo "- ✅ RLS pwa_settings bloqueia anon (HTTP ${code})" >> "$OUT"
    fi
  fi

  # Storage lgpd-exports: listar sem token deve falhar
  code=$(curl -s -o /tmp/health.body -w "%{http_code}" \
    "${SUPABASE_URL}/storage/v1/object/list/lgpd-exports") || true
  if [[ "$code" =~ ^(400|401|403)$ ]]; then
    echo "- ✅ Storage lgpd-exports bloqueia acesso não autenticado (HTTP ${code})" >> "$OUT"
  else
    echo "- ❌ Storage lgpd-exports respondeu HTTP ${code} sem auth" >> "$OUT"
    FAIL=1
  fi
else
  echo "- ⚠️ SUPABASE_URL/SUPABASE_ANON_KEY não configurados — pulei verificação RLS/Storage" >> "$OUT"
fi

echo >> "$OUT"
if [[ "$FAIL" == "1" ]]; then
  echo "**Resultado: FALHOU**" >> "$OUT"
  exit 1
fi
echo "**Resultado: OK**" >> "$OUT"
