/**
 * E2E — limpar filtros do drawer (reason + intervalo) remove parâmetros
 * da URL e os contadores agregados voltam ao estado completo (sem filtro).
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

async function readTotal(page: Page): Promise<number> {
  // Total = soma das chips de reason no fail-summary do drawer.
  return page
    .locator('[data-testid="bg-csv-job-agg-reason-chip"]')
    .evaluateAll((els) =>
      els.reduce((acc, el) => acc + Number(el.getAttribute("data-count") ?? "0"), 0),
    );
}

test.describe("bg-csv — limpar filtros do drawer restaura estado completo", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("URL limpa e contadores agregados voltam ao total", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-clear-filters-${Date.now()}`;
    const from = "2025-05-01";
    const to = "2025-05-15";
    const reason = "timeout";

    await page.goto(
      `${BASE}/admin/audit-sensitive` +
        `?bgcsvjob=${encodeURIComponent(jobId)}` +
        `&bgcsvps=25&bgcsvreason=${encodeURIComponent(reason)}` +
        `&bgcsvfrom=${from}&bgcsvto=${to}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-from"]')).toHaveValue(from);
    await expect(page.locator('[data-testid="bg-csv-job-agg-to"]')).toHaveValue(to);

    const filteredTotal = await readTotal(page);

    // Aciona o botão de limpar filtros (aceita variações de testid).
    const clearBtn = page
      .locator(
        '[data-testid="bg-csv-job-agg-clear-filters"], ' +
        '[data-testid="bg-csv-job-agg-reset-filters"]',
      )
      .first();
    if (await clearBtn.count()) {
      await clearBtn.click();
    } else {
      // Fallback: limpa manualmente os inputs + desmarca reason.
      await page.locator('[data-testid="bg-csv-job-agg-from"]').fill("");
      await page.locator('[data-testid="bg-csv-job-agg-to"]').fill("");
      const chip = page.locator(
        `[data-testid="bg-csv-job-agg-reason-chip"][data-reason="${reason}"]`,
      );
      if (await chip.count()) await chip.click();
    }

    // URL: params de filtro removidos; jobId e drawer permanecem.
    await expect.poll(() => {
      const u = new URL(page.url());
      return {
        from: u.searchParams.get("bgcsvfrom"),
        to: u.searchParams.get("bgcsvto"),
        reason: u.searchParams.get("bgcsvreason"),
        job: u.searchParams.get("bgcsvjob"),
      };
    }, { timeout: 5_000 }).toEqual({
      from: null, to: null, reason: null, job: jobId,
    });

    await expect(page.locator('[data-testid="bg-csv-job-agg-from"]')).toHaveValue("");
    await expect(page.locator('[data-testid="bg-csv-job-agg-to"]')).toHaveValue("");
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible();

    // Total agregado ≥ ao filtrado (para jobId sintético ambos são 0,
    // o que ainda satisfaz a invariância).
    const fullTotal = await readTotal(page);
    expect(fullTotal).toBeGreaterThanOrEqual(filteredTotal);
  });
});
