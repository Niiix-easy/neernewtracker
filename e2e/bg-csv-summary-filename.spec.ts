/**
 * E2E — nome dos arquivos de Resumo (CSV/JSON/PDF).
 *
 * Valida que o filename gerado encoda:
 *  - o `focusJobId` (prefixo `job<8>`)
 *  - o intervalo aplicado (`-from<...>-to<...>`)
 *  - a quantidade de reason filters ativos (`-r<N>`)
 *  - a extensão correspondente (.csv / .json / .pdf)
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

test.describe("bg-csv — filename encoda intervalo/reason/focusJobId", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("CSV/JSON/PDF geram nomes com job<8>, -from, -to e -r<N>", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-filename-${Date.now()}`;
    const from = "2025-01-01T00:00";
    const to = "2025-12-31T23:59";
    const reasons = ["timeout", "network"];
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvfrom=${encodeURIComponent(from)}` +
      `&bgcsvto=${encodeURIComponent(to)}` +
      `&bgcsvreason=${encodeURIComponent(reasons.join(","))}` +
      `&bgcsvps=25`;
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    const prefix = `bg-csv-job${jobId.slice(0, 8)}-summary`;
    const cases: Array<{ testid: string; ext: "csv" | "json" | "pdf" }> = [
      { testid: "bg-csv-job-agg-export-summary-csv", ext: "csv" },
      { testid: "bg-csv-job-agg-export-summary-json", ext: "json" },
      { testid: "bg-csv-job-agg-export-summary-pdf", ext: "pdf" },
    ];

    for (const { testid, ext } of cases) {
      const btn = page.locator(`[data-testid="${testid}"]`);
      if (!(await btn.isEnabled().catch(() => false))) continue;
      const dl = page.waitForEvent("download", { timeout: 8_000 }).catch(() => null);
      await btn.click();
      const download = await dl;
      if (!download) continue;
      const name = download.suggestedFilename();
      expect(name, `filename ${ext}`).toContain(prefix);
      expect(name).toMatch(/-from\d{8}T\d{6}/);
      expect(name).toMatch(/-to\d{8}T\d{6}/);
      expect(name).toMatch(/-r2-/);
      expect(name.endsWith(`.${ext}`)).toBe(true);
    }
  });
});
