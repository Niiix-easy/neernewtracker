/**
 * E2E: valida que "Tentar novamente" reexecuta o export JSON no MESMO escopo
 * ("todos filtrados") sem recarregar a página. Verifica preservação de
 * URL/estado e sucesso do download após o retry.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
const N = 400;

test("retry do stream JSON reexecuta no mesmo escopo sem reload", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");

  await page.addInitScript(
    ({ key, n }) => {
      const now = Date.now();
      const items = [] as unknown[];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${String(i).padStart(4, "0")}`,
          action: "export_success",
          actorId: null,
          actorEmail: "admin@test.local",
          target: `integ_${i % 3}`,
          targetType: "integration",
          details: `payload-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
      (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
    },
    { key: KEY, n: N },
  );

  await page.goto("/admin/audit-sensitive?integration=integ_1");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  // Marca a página para detectar reload posterior.
  await page.evaluate(() => { (window as unknown as { __noReload?: boolean }).__noReload = true; });

  const urlBefore = page.url();

  await page.getByTestId("audit-export-json").click();
  const err = page.getByTestId("audit-json-stream-error");
  await expect(err).toBeVisible({ timeout: 10_000 });

  // Confirma que o escopo continua "todos filtrados".
  await expect(page.getByTestId("audit-csv-page-only")).not.toBeChecked();

  // Remove a flag e reexecuta pelo botão de retry.
  await page.evaluate(() => {
    delete (window as unknown as { __forceExportFailure?: string }).__forceExportFailure;
  });

  const downloadPromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-json-stream-retry").click();
  const dl = await downloadPromise;
  expect(dl.suggestedFilename()).toMatch(/\.json$/);

  // Página NÃO recarregou — o flag setado ainda existe.
  const stillNoReload = await page.evaluate(
    () => (window as unknown as { __noReload?: boolean }).__noReload === true,
  );
  expect(stillNoReload).toBe(true);
  expect(page.url()).toBe(urlBefore);
});
