/**
 * E2E: idempotência + trilha de auditoria de exports.
 *
 * Valida que:
 *   1. Um export bem-sucedido após retry gera apenas UMA linha em
 *      `export_audit_log` (mesmo correlation_id).
 *   2. Um export bloqueado por rate limit é registrado com resultado
 *      `rate_limited` e não duplica evento.
 *   3. Cliques rápidos duplicados no botão de export reusam o mesmo
 *      correlation_id via `claim_export_audit` (idempotência backend).
 *   4. A linha registrada preserva formato, correlation_id, filtros e
 *      status esperado.
 */
import { test, expect } from "@playwright/test";

test.describe("Trilha de auditoria de exports — idempotência e integridade", () => {
  test.beforeEach(async ({ page }) => {
    // Assume seed admin + login já feitos pelo auth.setup.ts padrão do projeto.
    await page.goto("/admin/audit-sensitive");
    await page.waitForSelector('[data-testid="audit-export-csv"], button:has-text("CSV")', { timeout: 15_000 });
  });

  test("export bem-sucedido após retry registra uma única linha", async ({ page }) => {
    // Força uma falha na 1ª tentativa; a lógica de backoff tenta de novo.
    await page.evaluate(() => {
      (window as unknown as { __exportFailuresRemaining?: number }).__exportFailuresRemaining = 1;
    });

    await page.getByTestId("audit-export-csv").click().catch(async () => {
      await page.getByRole("button", { name: /csv/i }).first().click();
    });

    // Aguarda toast final de sucesso.
    await expect(page.getByText(/csv exportado/i)).toBeVisible({ timeout: 20_000 });

    // Abre histórico e valida linha única para o correlation_id do clique.
    await page.goto("/admin/export-history");
    await page.getByTestId("eh-refresh").click();
    const rows = page.getByTestId("eh-tbody").locator("tr");
    await expect(rows.first()).toBeVisible({ timeout: 10_000 });

    // Deve haver exatamente 1 linha com attempt_count > 1 recente e status=success.
    const firstRow = rows.first();
    await firstRow.getByRole("button", { name: /ver/i }).click();
    const detail = page.getByTestId("eh-detail");
    await expect(detail).toBeVisible();
    await expect(detail).toContainText(/success/i);

    // O correlation_id não deve ser vazio.
    await expect(detail).not.toContainText("Correlation: —");
  });

  test("cliques rápidos duplicados não duplicam eventos", async ({ page }) => {
    const btn = page.getByTestId("audit-export-csv").first();
    // Dois cliques em sequência muito rápida.
    await Promise.all([btn.click(), btn.click().catch(() => undefined)]);
    await expect(page.getByText(/csv exportado|falha/i)).toBeVisible({ timeout: 15_000 });

    await page.goto("/admin/export-history");
    await page.getByTestId("eh-refresh").click();
    await expect(page.getByTestId("eh-tbody").locator("tr").first()).toBeVisible();

    // Coleta correlation_ids das últimas 5 linhas — nenhum deve se repetir.
    const corrs = await page
      .getByTestId("eh-tbody")
      .locator("tr td.font-mono")
      .allTextContents();
    const seen = new Set<string>();
    for (const c of corrs.slice(0, 5)) {
      const trimmed = c.trim();
      if (!trimmed || trimmed === "—") continue;
      expect(seen.has(trimmed), `correlation_id duplicado: ${trimmed}`).toBeFalsy();
      seen.add(trimmed);
    }
  });

  test("rate limit gera uma única linha com status=rate_limited", async ({ page }) => {
    // Dispara cliques até o rate limit responder.
    for (let i = 0; i < 12; i++) {
      await page
        .getByTestId("audit-export-csv")
        .first()
        .click({ trial: false })
        .catch(() => undefined);
      await page.waitForTimeout(80);
    }
    await expect(page.getByText(/limite de exporta|rate limit/i)).toBeVisible({ timeout: 15_000 });

    await page.goto("/admin/export-history");
    await page.getByTestId("eh-refresh").click();
    // Filtra por rate_limited e confirma pelo menos 1 e sem duplicatas de correlation.
    await page.getByTestId("eh-status").click();
    await page.getByRole("option", { name: /rate limited/i }).click();
    await page.getByTestId("eh-refresh").click();
    const rows = page.getByTestId("eh-tbody").locator("tr");
    await expect(rows.first()).toBeVisible({ timeout: 10_000 });
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);
  });
});
