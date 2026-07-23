/**
 * E2E: simula rate-limit no export de /admin/audit-sensitive e valida que o
 * RateLimitBanner exibe retry_after_seconds + correlation_id e que os
 * botões de export ficam desabilitados sob os dois escopos ("página atual"
 * e "todos filtrados").
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

test.describe("audit-sensitive rate-limit banner", () => {
  test("banner + botões desabilitados em ambos os escopos", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    // Injeta bloqueio para CSV com retry_after=45s e correlation conhecido.
    const CORR = "exp_test_blocked_" + Date.now();
    await page.evaluate(async (corr) => {
      const mod = await import("/src/lib/export-rate-limit-store.ts");
      mod.blockExport({ format: "csv", correlationId: corr, retryAfterSeconds: 45 });
      mod.blockExport({ format: "json", correlationId: corr, retryAfterSeconds: 45 });
      mod.blockExport({ format: "pdf", correlationId: corr, retryAfterSeconds: 45 });
    }, CORR);

    for (const fmt of ["csv", "json", "pdf"] as const) {
      const banner = page.getByTestId(`rate-limit-banner-${fmt}`);
      await expect(banner).toBeVisible();
      const countdown = await page.getByTestId(`rate-limit-countdown-${fmt}`).textContent();
      expect(countdown ?? "").toMatch(/\d+s/);
      await expect(page.getByTestId(`rate-limit-corr-${fmt}`)).toContainText(CORR);
    }

    // Escopo "página atual" — botão CSV desabilitado.
    await page.getByTestId("audit-csv-page-only").check();
    await expect(page.getByTestId("audit-export-csv")).toBeDisabled();
    await expect(page.getByTestId("audit-export-json")).toBeDisabled();
    await expect(page.getByTestId("audit-export-pdf")).toBeDisabled();

    // Escopo "todos filtrados".
    await page.getByTestId("audit-csv-page-only").uncheck();
    await expect(page.getByTestId("audit-export-csv")).toBeDisabled();
    await expect(page.getByTestId("audit-export-json")).toBeDisabled();
    await expect(page.getByTestId("audit-export-pdf")).toBeDisabled();

    // Limpa e reabilita — botões voltam a ficar habilitados.
    await page.evaluate(async () => {
      const mod = await import("/src/lib/export-rate-limit-store.ts");
      mod.clearExportBlock("csv");
      mod.clearExportBlock("json");
      mod.clearExportBlock("pdf");
    });
    await expect(page.getByTestId(`rate-limit-banner-csv`)).toHaveCount(0);
    await expect(page.getByTestId("audit-export-csv")).toBeEnabled();
  });
});
