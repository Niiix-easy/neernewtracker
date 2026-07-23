/**
 * E2E: banner "Restaurando…" com aria-live em /admin/audit-sensitive.
 * Aparece quando a URL traz params não-default; some após ~800ms.
 * Não aparece quando a rota é acessada sem query params.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

test.describe("audit-sensitive restoring banner", () => {
  test("URL com params → banner visível brevemente com aria-live", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive?q=foo&sort=action&dir=asc");
    const banner = page.getByTestId("audit-restoring-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute("role", "status");
    await expect(banner).toHaveAttribute("aria-live", "polite");
    // some após ~800ms
    await expect(banner).toHaveCount(0, { timeout: 3000 });
  });

  test("URL limpa → banner nunca aparece", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();
    await expect(page.getByTestId("audit-restoring-banner")).toHaveCount(0);
  });
});
