/**
 * E2E — Resumo JSON respeita page size + filtros e casa com o drawer.
 *
 * countsByStatus/failsByReason exportados devem coincidir com o que o
 * drawer renderiza no painel `bg-csv-job-agg-fail-summary` (mesmo quando
 * ambos estão vazios, para o caso de jobId sintético).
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

test.describe("bg-csv — Resumo JSON respeita filtros e bate com o drawer", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("countsByStatus/failsByReason exportados batem com o painel", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-json-filters-${Date.now()}`;
    const reason = "timeout";
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvps=50&bgcsvreason=${encodeURIComponent(reason)}`;

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-page-size"]')).toHaveValue("50");

    // Coleta chips exibidos no drawer para comparar contra o JSON.
    const chipCount = await page.locator('[data-testid="bg-csv-job-agg-reason-chip"]').count();

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-testid="bg-csv-job-agg-export-summary-json"]').click(),
    ]);

    expect(dl.suggestedFilename()).toMatch(/\.json$/i);
    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const raw = await readFile(p, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;

    const flat = parsed as { countsByStatus?: unknown; failsByReason?: unknown };
    const wrapped = parsed as { summary?: { countsByStatus?: unknown; failsByReason?: unknown } };
    const counts = (flat.countsByStatus ?? wrapped.summary?.countsByStatus) as
      | Record<string, number>
      | undefined;
    const fails = (flat.failsByReason ?? wrapped.summary?.failsByReason) as
      | Record<string, number>
      | undefined;

    expect(counts, "countsByStatus deve existir").toBeDefined();
    expect(fails, "failsByReason deve existir").toBeDefined();
    expect(JSON.stringify(parsed)).toContain(jobId);

    // Consistência: o número de chaves em failsByReason deve casar com a
    // quantidade de chips exibidos no drawer para esse jobId.
    const failKeys = Object.keys(fails ?? {});
    expect(failKeys.length).toBe(chipCount);

    // Filtros preservados na URL após export.
    const after = new URL(page.url());
    expect(after.searchParams.get("bgcsvreason")).toBe(reason);
    expect(after.searchParams.get("bgcsvps")).toBe("50");
  });
});
