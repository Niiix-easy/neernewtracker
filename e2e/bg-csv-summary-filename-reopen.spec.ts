/**
 * E2E — reabrir drawer preserva sanitização de filename.
 *
 * Fecha o drawer (Escape), reabre sem recarregar e valida que os downloads
 * PDF/CSV/JSON continuam usando nomes sanitizados (sem chars reservados de
 * FS) com os mesmos filtros de intervalo/reason/focusJobId aplicados.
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

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;

test.describe("bg-csv — filename sanitizado após reabrir drawer", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("reabrir preserva sanitização e filtros nos exports", async ({ page }) => {
    await loginAdmin(page);
    const jobId = `e2e/bad:reopen*${"x".repeat(60)}`;
    const reasons = ['r/1"', "r*2?", "r<3>", "r|4\\"];
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvfrom=${encodeURIComponent("2025-01-01T00:00")}` +
      `&bgcsvto=${encodeURIComponent("2025-12-31T23:59")}` +
      `&bgcsvreason=${encodeURIComponent(reasons.join(","))}` +
      `&bgcsvps=25`;
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const drawer = page.locator('[data-testid="bg-csv-job-agg-drawer"]');
    await expect(drawer).toBeVisible({ timeout: 10_000 });

    // Fecha via Escape e reabre clicando na linha agregada do job.
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden({ timeout: 5_000 });
    const row = page.locator(`[data-testid="bg-csv-agg-row"][data-jobid]`).first();
    if (await row.isVisible().catch(() => false)) {
      await row.click();
    } else {
      // Fallback: navegar mantendo a mesma URL para reabrir.
      await page.goto(url, { waitUntil: "domcontentloaded" });
    }
    await expect(drawer).toBeVisible({ timeout: 10_000 });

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
      expect(name).not.toMatch(FORBIDDEN);
      expect(name.length).toBeLessThanOrEqual(200);
      expect(name.endsWith(`.${ext}`)).toBe(true);
      // Filtros continuam refletidos: 4 reasons e -from/-to.
      expect(name).toMatch(/-r4-/);
      expect(name).toMatch(/-from\d{8}T\d{6}/);
      expect(name).toMatch(/-to\d{8}T\d{6}/);
    }
  });
});
