#!/usr/bin/env bash
# Roda a suíte E2E "admin" em modo mock: sem credenciais reais, autenticação
# via stub (localStorage + intercept de /auth/v1/user). Gera automaticamente
# `playwright-report/` (HTML) e `test-results/` (traces, screenshots, vídeos, HAR).
set -euo pipefail

export E2E_MOCK_AUTH="1"
export TEST_ADMIN_EMAIL="${TEST_ADMIN_EMAIL:-mock-admin@e2e.local}"
export TEST_ADMIN_PASSWORD="${TEST_ADMIN_PASSWORD:-mock-password}"
export E2E_ADMIN_EMAIL="${TEST_ADMIN_EMAIL}"
export E2E_ADMIN_PASS="${TEST_ADMIN_PASSWORD}"

# Retries e artefatos ricos por padrão (override com E2E_FLAKY_RETRIES=0 se
# quiser reproduzir falhas sem retry).
export E2E_FLAKY_RETRIES="${E2E_FLAKY_RETRIES:-1}"
export PW_REPORT_DIR="${PW_REPORT_DIR:-playwright-report}"
export PW_RESULTS_DIR="${PW_RESULTS_DIR:-test-results}"

REPORTERS="${REPORTERS:-list,html}"

# Limpa artefatos antigos para não misturar runs.
rm -rf "$PW_REPORT_DIR" "$PW_RESULTS_DIR" || true
mkdir -p "$PW_REPORT_DIR" "$PW_RESULTS_DIR"

echo "▶ Rodando E2E admin (mock) — reporter=$REPORTERS retries=$E2E_FLAKY_RETRIES"
set +e
bunx playwright test \
  --grep-invert @stripe-live \
  --reporter="$REPORTERS" \
  --output="$PW_RESULTS_DIR" \
  "$@"
STATUS=$?
set -e

echo ""
echo "─────────────────────────────────────────────────────────"
echo "Report HTML : $PW_REPORT_DIR/index.html"
echo "Artefatos   : $PW_RESULTS_DIR/ (traces, screenshots, HAR)"
echo "Ver report  : bunx playwright show-report $PW_REPORT_DIR"
echo "─────────────────────────────────────────────────────────"
exit $STATUS
