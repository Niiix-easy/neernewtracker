/**
 * E2E — anti-colisão de filenames sob truncamento.
 *
 * Dois cenários com filtros diferentes o suficiente para produzir
 * nomes que colidiriam se o truncamento fosse ingênuo (só slice).
 * Valida que `safeFilename` gera nomes distintos preservando extensão.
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

async function grabFilename(page: Page, testid: string): Promise<string | null> {
  const btn = page.locator(`[data-testid="${testid}"]`);
  if (!(await btn.isEnabled().catch(() => false))) return null;
  const [dl] = await Promise.all([page.waitForEvent("download"), btn.click()]);
  return dl.suggestedFilename();
}

test.describe("bg-csv — filenames distintos sob truncamento", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("dois filtros diferentes não colidem quando truncado", async ({ page }) => {
    await loginAdmin(page);

    // Base comum longa o bastante para empurrar o corte de truncamento
    // até antes das partes diferenciadoras dos dois cenários.
    const baseJob = "collision-job-" + "q".repeat(140);
    const baseReasons = "very-long-reason-" + "y".repeat(100);
    const from = "2025-05-01";
    const to = "2025-05-31";

    // Cenário A: reasons + "-alpha"
    const urlA =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(baseJob + "-A")}` +
      `&bgcsvfrom=${from}&bgcsvto=${to}` +
      `&bgcsvreason=${encodeURIComponent(baseReasons + "-alpha")}` +
      `&bgcsvps=25`;
    await page.goto(urlA, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    const aPdf = await grabFilename(page, "bg-csv-job-agg-export-summary-pdf");
    const aCsv = await grabFilename(page, "bg-csv-job-agg-export-summary-csv");
    const aJson = await grabFilename(page, "bg-csv-job-agg-export-summary-json");

    // Cenário B: reasons + "-beta"
    const urlB =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(baseJob + "-B")}` +
      `&bgcsvfrom=${from}&bgcsvto=${to}` +
      `&bgcsvreason=${encodeURIComponent(baseReasons + "-beta")}` +
      `&bgcsvps=25`;
    await page.goto(urlB, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    const bPdf = await grabFilename(page, "bg-csv-job-agg-export-summary-pdf");
    const bCsv = await grabFilename(page, "bg-csv-job-agg-export-summary-csv");
    const bJson = await grabFilename(page, "bg-csv-job-agg-export-summary-json");

    // Ao menos uma variante (formato) precisa estar realmente truncada
    // para o teste ser significativo — se nada truncou, ainda garantimos
    // não-igualdade porque jobId/reason diferem.
    for (const [a, b, ext] of [
      [aPdf, bPdf, "pdf"],
      [aCsv, bCsv, "csv"],
      [aJson, bJson, "json"],
    ] as const) {
      if (!a || !b) continue;
      expect(a.endsWith(`.${ext}`)).toBe(true);
      expect(b.endsWith(`.${ext}`)).toBe(true);
      expect(a.length).toBeLessThanOrEqual(200);
      expect(b.length).toBeLessThanOrEqual(200);
      expect(a, `filenames ${ext} não podem colidir sob truncamento`).not.toBe(b);
    }
  });
});
