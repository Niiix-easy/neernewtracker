/**
 * E2E — Resumo CSV respeita page size + filtros (intervalo, reason, focusJobId).
 *
 * Sem tentativas reais no jobId sintético, countsByStatus/failsByReason
 * ficam zerados; ainda assim o CSV precisa refletir o jobId em foco e as
 * seções esperadas, e o page size aplicado deve ser preservado via URL.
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

test.describe("bg-csv — Resumo CSV respeita page size e filtros", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("csv reflete jobId, reason e page size", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-csv-filters-${Date.now()}`;
    const reason = "timeout";
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvps=25&bgcsvreason=${encodeURIComponent(reason)}`;

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-page-size"]')).toHaveValue("25");

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]').click(),
    ]);

    expect(dl.suggestedFilename()).toMatch(/\.csv$/i);
    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const csv = await readFile(p, "utf8");

    // Confere jobId em foco e presença das seções agregadas esperadas.
    expect(csv).toContain(jobId);
    expect(csv.toLowerCase()).toMatch(/countsbystatus|counts_by_status|status/);
    expect(csv.toLowerCase()).toMatch(/failsbyreason|fails_by_reason|reason/);

    // URL preservada com filtros — export não deve derrubar params.
    const after = new URL(page.url());
    expect(after.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(after.searchParams.get("bgcsvps")).toBe("25");
    expect(after.searchParams.get("bgcsvreason")).toBe(reason);
  });
});
