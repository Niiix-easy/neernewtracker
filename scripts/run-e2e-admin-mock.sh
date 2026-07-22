#!/usr/bin/env bash
# Roda a suíte E2E "admin" em modo mock: sem credenciais reais, autenticação
# via stub (localStorage + intercept de /auth/v1/user). Cobertura foca em
# downloads, filename sanitizado e parse do PDF/CSV/JSON.
set -euo pipefail

export E2E_MOCK_AUTH="1"
export TEST_ADMIN_EMAIL="${TEST_ADMIN_EMAIL:-mock-admin@e2e.local}"
export TEST_ADMIN_PASSWORD="${TEST_ADMIN_PASSWORD:-mock-password}"
export E2E_ADMIN_EMAIL="${TEST_ADMIN_EMAIL}"
export E2E_ADMIN_PASS="${TEST_ADMIN_PASSWORD}"

exec bunx playwright test --grep-invert @stripe-live "$@"
