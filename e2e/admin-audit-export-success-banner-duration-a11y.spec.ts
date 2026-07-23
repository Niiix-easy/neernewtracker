/**
 * E2E: banner de sucesso do export CSV e JSON exibe durationMs
 * e anuncia acessivelmente via role=status, aria-live=polite,
 * aria-atomic=true e aria-describedby.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";

async function seed(page: Page, n: number) {
  await page.addInitScript(({ key, n }) => {
    const now = Date.now();
    const items = [] as unknown[];
    for (let i = 0; i < n; i++) {
      items.push({
        id: `corr_${i}`,
        action: "export_success",
        actorId: null,
        actorEmail: "admin@test.local",
        target: "integ",
        targetType: "integration",
        details: `p-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
  }, { key: KEY, n });
}

for (const kind of ["csv", "json"] as const) {
  test(`Banner de sucesso ${kind.toUpperCase()} exibe durationMs com a11y`, async ({ page }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await seed(page, kind === "csv" ? 400 : 300);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByTestId(`audit-export-${kind}`).click();
    await dlPromise;

    const banner = page.getByTestId(`audit-${kind}-stream-success`);
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toHaveAttribute("role", "status");
    await expect(banner).toHaveAttribute("aria-live", "polite");
    await expect(banner).toHaveAttribute("aria-atomic", "true");
    await expect(banner).toHaveAttribute("aria-describedby", `audit-${kind}-stream-success-desc`);

    const desc = page.locator(`#audit-${kind}-stream-success-desc`);
    await expect(desc).toBeVisible();

    const duration = page.getByTestId(`audit-${kind}-stream-success-duration`);
    const dText = await duration.innerText();
    const m = dText.match(/durationMs=(\d+)/);
    expect(m, `durationMs deve aparecer no banner ${kind}`).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(0);

    await expect(page.getByTestId(`audit-${kind}-stream-success-rows`)).toContainText(/rowCount=\d+/);
    await expect(page.getByTestId(`audit-${kind}-stream-success-correlation`)).toContainText(/correlationId=/);
  });
}
