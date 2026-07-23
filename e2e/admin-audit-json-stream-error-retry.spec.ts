/**
 * E2E: quando o streaming JSON falha ANTES do download, o usuário vê uma
 * mensagem de erro clara (role=alert, aria-live=assertive) e um botão
 * "Tentar novamente" que reexecuta o export sem recarregar a página.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
const N = 500;

test("erro no stream JSON mostra retry e recupera sem reload", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");

  await page.addInitScript(
    ({ key, n }) => {
      const now = Date.now();
      const items = [];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${String(i).padStart(4, "0")}`,
          action: "export_success",
          actorId: null,
          actorEmail: "admin@test.local",
          target: "integ_x",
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

  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();

  const err = page.getByTestId("audit-json-stream-error");
  await expect(err).toBeVisible({ timeout: 10_000 });
  await expect(err).toHaveAttribute("role", "alert");
  await expect(err).toHaveAttribute("aria-live", "assertive");

  // Remove a flag antes de clicar em "Tentar novamente" — o export deve suceder.
  await page.evaluate(() => {
    delete (window as unknown as { __forceExportFailure?: string }).__forceExportFailure;
  });

  const downloadPromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-json-stream-retry").click();

  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  await expect(err).toBeHidden({ timeout: 5_000 });
});
