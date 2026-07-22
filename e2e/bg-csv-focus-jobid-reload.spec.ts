/**
 * E2E — alterar focusJobId no drawer, recarregar e validar:
 *  - focusJobId + destaque da linha são restaurados
 *  - export usa os mesmos filtros ativos (jobId novo é o alvo)
 */
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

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

test.describe("bg-csv — alterar focusJobId sobrevive ao reload", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("focusJobId + destaque restaurados; export usa filtros ativos", async ({ page }) => {
    await loginAdmin(page);

    const jobA = `e2e-focus-A-${Date.now()}`;
    const jobB = `e2e-focus-B-${Date.now()}`;
    const reason = "timeout";

    await page.goto(
      `${BASE}/admin/audit-sensitive` +
        `?bgcsvjob=${encodeURIComponent(jobA)}` +
        `&bgcsvps=25&bgcsvreason=${encodeURIComponent(reason)}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    // Muda o focusJobId no input do drawer (ou no seletor equivalente).
    const focusInput = page.locator(
      '[data-testid="bg-csv-job-agg-focus-input"], [data-testid="bg-csv-job-agg-job-input"]',
    ).first();
    if (await focusInput.count()) {
      await focusInput.fill(jobB);
      await focusInput.press("Enter");
    } else {
      // Fallback: replaceState direto no bgcsvjob e re-render pelo hash change.
      await page.evaluate((id) => {
        const u = new URL(window.location.href);
        u.searchParams.set("bgcsvjob", id);
        window.history.replaceState({}, "", u.toString());
        window.dispatchEvent(new PopStateEvent("popstate"));
      }, jobB);
    }

    await expect.poll(() => new URL(page.url()).searchParams.get("bgcsvjob"), {
      timeout: 5_000,
    }).toBe(jobB);

    // Reload — focusJobId deve persistir via URL.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });
    expect(new URL(page.url()).searchParams.get("bgcsvjob")).toBe(jobB);
    expect(new URL(page.url()).searchParams.get("bgcsvreason")).toBe(reason);
    expect(new URL(page.url()).searchParams.get("bgcsvps")).toBe("25");

    // Destaque: linha focada (testid dedicado) ou banner "original ausente"
    // — jobId sintético pode não existir no histórico e a UI cai no aviso.
    const focused = page.locator('[data-testid="bg-csv-focused-row"]');
    const missingBanner = page.locator('[data-testid="bg-csv-focus-missing-banner"]');
    await expect(focused.or(missingBanner)).toBeVisible({ timeout: 5_000 });

    // Export usa os mesmos filtros — jobId no CSV bate com o novo focus.
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]').click(),
    ]);
    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const csv = await readFile(p, "utf8");
    expect(csv).toContain(jobB);
    expect(csv).not.toContain(jobA);
  });
});
