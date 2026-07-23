/**
 * E2E: export JSON no escopo "página atual" — valida sucesso, retry preservando
 * o escopo (sem reload) e navegabilidade por teclado com foco correto após o
 * fluxo de erro/retry.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";

async function seed(page: import("@playwright/test").Page, n: number, forceFail = false) {
  await page.addInitScript(
    ({ key, n, forceFail }) => {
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
      if (forceFail) (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
    },
    { key: KEY, n, forceFail },
  );
}

test("JSON export em página atual: sucesso + download", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 60);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  // Ativa "somente página atual".
  const pageOnly = page.getByTestId("audit-csv-page-only");
  await pageOnly.check();
  await expect(pageOnly).toBeChecked();

  const dl = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-json").click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/scope-page.*\.json$/);

  // Progress banner de streaming NÃO deve aparecer em escopo "page".
  await expect(page.getByTestId("audit-json-stream-progress")).toHaveCount(0);
});

test("JSON export em página atual: retry preserva escopo sem reload e mantém foco navegável", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 80, true);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-csv-page-only").check();
  await page.evaluate(() => { (window as unknown as { __noReload?: boolean }).__noReload = true; });

  await page.getByTestId("audit-export-json").click();

  const err = page.getByTestId("audit-json-stream-error");
  await expect(err).toBeVisible({ timeout: 10_000 });
  await expect(err).toHaveAttribute("role", "alert");

  // correlationId aparece no banner de erro.
  await expect(page.getByTestId("audit-json-stream-error-correlation")).toBeVisible();

  // Foco no botão de retry após o erro.
  await expect.poll(async () =>
    page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("data-testid") ?? null),
  ).toBe("audit-json-stream-retry");

  // Navegação por teclado: Tab move para o botão "Fechar" (dismiss).
  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.getAttribute("data-testid") ?? null,
  );
  expect(focused).toBe("audit-json-stream-error-dismiss");

  // Remove flag e clica retry — escopo permanece "page".
  await page.evaluate(() => {
    delete (window as unknown as { __forceExportFailure?: string }).__forceExportFailure;
  });
  const dl = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-json-stream-retry").click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/scope-page.*\.json$/);

  await expect(page.getByTestId("audit-csv-page-only")).toBeChecked();

  // Nenhum reload.
  const stillNoReload = await page.evaluate(
    () => (window as unknown as { __noReload?: boolean }).__noReload === true,
  );
  expect(stillNoReload).toBe(true);
});
