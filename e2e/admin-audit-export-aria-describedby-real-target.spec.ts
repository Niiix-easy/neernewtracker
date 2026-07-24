/**
 * E2E: aria-describedby dos banners de sucesso e falha referencia um
 * elemento existente com texto esperado (não vazio) em CSV e JSON.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";

async function seed(page: Page, n: number, forceFail?: "csv" | "json") {
  await page.addInitScript(({ key, n, ff }) => {
    const items = Array.from({ length: n }, (_, i) => ({
      id: `corr_${i}`, action: "export_success", actorId: null,
      actorEmail: "admin@test.local", target: "integ", targetType: "integration",
      details: `p-${i}`, route: "/admin/audit-sensitive",
      createdAt: new Date(Date.now() - i * 1000).toISOString(),
    }));
    window.localStorage.setItem(key, JSON.stringify(items));
    if (ff) (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = ff;
  }, { key: KEY, n, ff: forceFail });
}

async function assertDescribedBy(page: Page, bannerTestId: string) {
  const banner = page.getByTestId(bannerTestId);
  await expect(banner).toBeVisible({ timeout: 15_000 });
  const id = await banner.getAttribute("aria-describedby");
  expect(id, `aria-describedby em ${bannerTestId}`).toBeTruthy();
  const descLoc = page.locator(`#${id}`);
  await expect(descLoc).toHaveCount(1);
  await expect(descLoc).toBeVisible();
  const text = (await descLoc.innerText()).trim();
  expect(text.length).toBeGreaterThan(0);
  return text;
}

test("aria-describedby: banners de sucesso CSV e JSON apontam para descrição real", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 40);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  const dl1 = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-csv").click();
  await dl1;
  const csvText = await assertDescribedBy(page, "audit-csv-stream-success");
  expect(csvText.toLowerCase()).toMatch(/csv|conclu/);

  const dl2 = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-json").click();
  await dl2;
  const jsonText = await assertDescribedBy(page, "audit-json-stream-success");
  expect(jsonText.toLowerCase()).toMatch(/json|conclu|fallback/);
});

for (const kind of ["csv", "json"] as const) {
  test(`aria-describedby: banner de falha ${kind.toUpperCase()} referencia descrição real`, async ({ page }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await seed(page, 100, kind);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    await page.getByTestId(`audit-export-${kind}`).click();
    const text = await assertDescribedBy(page, `audit-${kind}-stream-error`);
    expect(text.length).toBeGreaterThan(3);
    // Deve conter algum indicador de erro/falha
    expect(text.toLowerCase()).toMatch(/falh|erro|fail/);
  });
}
