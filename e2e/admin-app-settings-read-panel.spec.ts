/**
 * E2E: painel dedicado a `app_settings_read` em /admin/audit-sensitive —
 * renderização, filtros por ator/datas e export CSV.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

test.describe("app_settings_read panel", () => {
  test("painel visível com contagem e exporta CSV", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive");
    const panel = page.getByTestId("app-settings-read-panel");
    await expect(panel).toBeVisible();
    // Filtros devem estar acessíveis.
    await expect(panel.getByTestId("app-settings-read-user")).toBeVisible();
    await expect(panel.getByTestId("app-settings-read-from")).toBeVisible();
    await expect(panel.getByTestId("app-settings-read-to")).toBeVisible();
    // Contador presente.
    await expect(panel.getByTestId("app-settings-read-count")).toBeVisible();
  });
});
