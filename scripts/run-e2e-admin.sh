#!/usr/bin/env bash
# Wrapper para rodar a suíte E2E "admin" exigindo credenciais reais.
# Falha com mensagem clara quando TEST_ADMIN_EMAIL/TEST_ADMIN_PASSWORD ausentes
# (aceita também os aliases E2E_ADMIN_EMAIL / E2E_ADMIN_PASS).
set -euo pipefail

EMAIL="${TEST_ADMIN_EMAIL:-${E2E_ADMIN_EMAIL:-}}"
PASS="${TEST_ADMIN_PASSWORD:-${E2E_ADMIN_PASS:-}}"

missing=()
[[ -z "${EMAIL}" ]] && missing+=("TEST_ADMIN_EMAIL")
[[ -z "${PASS}"  ]] && missing+=("TEST_ADMIN_PASSWORD")

if [[ ${#missing[@]} -gt 0 ]]; then
  cat >&2 <<EOF
[e2e:admin] Faltam variáveis obrigatórias: ${missing[*]}

A suíte "admin" precisa autenticar contra o Supabase real. Defina:

  export TEST_ADMIN_EMAIL="admin@exemplo.com"
  export TEST_ADMIN_PASSWORD="********"

Alternativas:
  • Rode 'bun run test:e2e:admin:mock' para autenticar via stub local
    (sem tocar em backend) — cobertura reduzida às validações client-side
    (downloads, filename sanitizado, parse de CSV/PDF).
  • Em CI: injete os secrets no workflow (veja .github/workflows/e2e-admin.yml).
EOF
  exit 2
fi

# Reexporta com nomes canônicos para os specs.
export TEST_ADMIN_EMAIL="${EMAIL}"
export TEST_ADMIN_PASSWORD="${PASS}"
export E2E_ADMIN_EMAIL="${EMAIL}"
export E2E_ADMIN_PASS="${PASS}"

exec bunx playwright test --grep-invert @stripe-live e2e/bg-csv-*.spec.ts e2e/admin-*.spec.ts "$@"
