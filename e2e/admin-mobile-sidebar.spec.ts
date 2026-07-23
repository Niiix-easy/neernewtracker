/**
 * E2E — comportamento mobile do Sidebar (Sheet) no /admin.
 *
 * Valida:
 *  - Sidebar não aparece expandida por padrão no mobile.
 *  - SidebarTrigger abre a Sheet (role="dialog").
 *  - Clicar em um link dentro da Sheet navega para a rota e a Sheet fecha.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";

test.describe("admin sidebar mobile @mobile", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("Sheet abre pelo trigger e navega ao clicar em item", async ({ page }) => {
    await loginAdminOrMock(page, BASE);
    await page.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded" });

    // Dialog do sidebar não deve estar visível ainda.
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Abre a Sheet via trigger no header.
    const trigger = page.getByRole("button", { name: /toggle sidebar|abrir|menu/i }).first();
    await trigger.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Clica em um item conhecido dentro da Sheet.
    const resumoLink = dialog.getByRole("link", { name: /resumo/i }).first();
    await expect(resumoLink).toBeVisible();
    await resumoLink.click();

    await page.waitForURL(/\/resumo/);
    // Sheet fecha após navegação.
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
