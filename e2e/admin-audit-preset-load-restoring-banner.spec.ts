/**
 * E2E: ao carregar um preset em /admin/audit-sensitive, o banner de
 * restoring aparece com aria-live=polite e some após o tempo previsto.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const PRESETS_KEY = "neertracker.admin.sensitive.presets.v1";

test("carregar preset dispara banner restoring com aria-live=polite", async ({ page }) => {
  await loginAdminOrMock(page, "");
  await page.addInitScript((k) => window.localStorage.removeItem(k), PRESETS_KEY);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  // Setup: aplica filtros e salva preset via dialog.
  await page.getByTestId("audit-filter-q").fill("cancel");
  await page.getByTestId("audit-sort-action").click();
  await page.waitForTimeout(400);
  await page.getByTestId("audit-preset-menu").click();
  await page.getByTestId("audit-preset-save").click();
  await page.getByTestId("audit-preset-save-name-input").fill("preset-restoring");
  await page.getByTestId("audit-preset-save-confirm").click();

  // Limpa filtros para garantir que o banner reaparecerá ao carregar.
  await page.getByTestId("audit-filter-q").fill("");
  await page.waitForTimeout(500);
  // Banner do carregamento inicial (se houve) já saiu.
  await expect(page.getByTestId("audit-restoring-banner")).toHaveCount(0);

  // Carrega o preset — deve disparar o banner de restoring.
  await page.getByTestId("audit-preset-menu").click();
  await page.locator('[data-testid^="audit-preset-item-"]').first().click();

  const banner = page.getByTestId("audit-restoring-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toHaveAttribute("role", "status");
  await expect(banner).toHaveAttribute("aria-live", "polite");

  // Some após ~800ms.
  await expect(banner).toHaveCount(0, { timeout: 3000 });

  // Filtros do preset foram aplicados.
  await expect(page.getByTestId("audit-filter-q")).toHaveValue("cancel");
});
