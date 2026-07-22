/**
 * E2E — durante o download do PDF, os botões CSV/JSON/PDF ficam
 * desabilitados com aria-busy="true" e retornam ao estado normal depois.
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

test.describe("bg-csv — estado busy dos botões de export durante o PDF", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("PDF em geração desabilita CSV/JSON/PDF e libera ao terminar", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-busy-${Date.now()}`;
    await page.goto(`${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    const pdf = page.locator('[data-testid="bg-csv-job-agg-export-summary-pdf"]');
    const csv = page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]');
    const json = page.locator('[data-testid="bg-csv-job-agg-export-summary-json"]');

    // Dispara download e observa o estado busy imediatamente.
    const dlPromise = page.waitForEvent("download");
    await pdf.click();

    // aria-busy=true no PDF logo após o clique (janela apertada — poll curto).
    await expect
      .poll(() => pdf.getAttribute("aria-busy"), { timeout: 2_000 })
      .toBe("true");
    // Enquanto ocupado, os outros dois também ficam desabilitados.
    await expect(csv).toBeDisabled();
    await expect(json).toBeDisabled();

    const dl = await dlPromise;
    expect(dl.suggestedFilename()).toMatch(/\.pdf$/i);

    // Após o download, botões voltam ao estado normal.
    await expect(pdf).toBeEnabled({ timeout: 5_000 });
    await expect(pdf).not.toHaveAttribute("aria-busy", "true");
    await expect(csv).toBeEnabled();
    await expect(json).toBeEnabled();
  });
});
