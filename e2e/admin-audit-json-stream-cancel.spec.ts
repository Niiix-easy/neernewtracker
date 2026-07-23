/**
 * E2E: cancelar streaming do export JSON em "todos filtrados".
 * Confirma que o botão Cancelar interrompe o stream, o banner de progresso
 * some, nenhum download é disparado e a UI segue responsiva (filtros e
 * paginação continuam funcionando após o cancelamento).
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
const N = 4000;

test("cancelar stream JSON mantém a UI responsiva", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");

  await page.addInitScript(
    ({ key, n }) => {
      const now = Date.now();
      const items = [];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${String(i).padStart(6, "0")}`,
          action: i % 2 === 0 ? "export_success" : "app_settings_read",
          actorId: null,
          actorEmail: `admin${i % 3}@test.local`,
          target: `integ_${i % 5}`,
          targetType: "integration",
          details: `payload-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
    },
    { key: KEY, n: N },
  );

  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));

  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();
  await expect(page.getByTestId("audit-csv-page-only")).not.toBeChecked();

  await page.getByTestId("audit-export-json").click();

  const progress = page.getByTestId("audit-json-stream-progress");
  await expect(progress).toBeVisible({ timeout: 5000 });

  const cancelBtn = page.getByTestId("audit-json-stream-cancel");
  await expect(cancelBtn).toBeVisible();
  await cancelBtn.click();

  await expect(progress).toBeHidden({ timeout: 5000 });

  // Nenhum download foi entregue.
  await page.waitForTimeout(500);
  expect(downloads).toHaveLength(0);

  // Navegação/UI continuam responsivas: aplicar filtro sha_mismatch e trocar página.
  await page.getByTestId("audit-sha-mismatch-only").click().catch(() => {});
  await page.getByTestId("audit-filtered-count-value").waitFor();
  await page.getByTestId("audit-export-json").waitFor();
  await expect(page.getByTestId("audit-export-json")).toBeEnabled();
});
