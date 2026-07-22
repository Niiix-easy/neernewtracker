/**
 * E2E — Resumo CSV com falha (500 no backend + createObjectURL rejeita
 * para Blobs CSV client-side). UI mostra erro, não baixa arquivo e
 * botões voltam ao estado normal.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth?tab=signin`);
  await page.getByLabel(/e-?mail/i).fill(EMAIL!);
  await page.getByLabel(/senha/i).first().fill(PASS!);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin|dashboard|marketplaces)/i, { timeout: 15_000 });
}

test.describe("bg-csv — Resumo CSV com falha 500", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("mostra erro, não baixa arquivo e libera botões", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-csv-fail-${Date.now()}`;
    await page.goto(
      `${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}&bgcsvps=25`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    // Backend: qualquer POST em rotas de summary/export/shareBgCsv → 500.
    await page.route(/summary|shareBgCsv|export/i, async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "internal_error" }),
        });
      } else {
        await route.continue();
      }
    });

    // Client-side: força falha para Blobs CSV.
    await page.evaluate(() => {
      const orig = URL.createObjectURL.bind(URL);
      // @ts-expect-error monkey-patch pro teste
      URL.createObjectURL = (b: Blob) => {
        if (b && typeof b.type === "string" && /csv/i.test(b.type)) {
          throw new Error("simulated_csv_failure");
        }
        return orig(b);
      };
    });

    let downloaded = false;
    page.on("download", () => { downloaded = true; });

    const btn = page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]');
    await btn.click().catch(() => { /* handler pode rejeitar */ });

    await expect(
      page.getByText(/(falha|erro).*(export|resumo|csv|gerar)/i).first(),
    ).toBeVisible({ timeout: 5_000 });

    await page.waitForTimeout(1_000);
    expect(downloaded, "não deve baixar arquivo quando o export falha").toBe(false);

    await expect(btn).not.toHaveAttribute("aria-busy", "true");
    await expect(btn).toBeEnabled();
    await expect(page.locator('[data-testid="bg-csv-job-agg-export-summary-json"]')).toBeEnabled();
    await expect(page.locator('[data-testid="bg-csv-job-agg-export-summary-pdf"]')).toBeEnabled();
  });
});
