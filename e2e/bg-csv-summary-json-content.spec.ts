/**
 * E2E — Resumo JSON: valida que o arquivo baixado contém o intervalo
 * (from/to), o(s) reason filter(s) selecionado(s) e as contagens
 * agregadas (countsByStatus + failsByReason) aplicadas no drawer.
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

test.describe("bg-csv — Resumo JSON: intervalo + reason + contagens agregadas", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("JSON contém from/to/reason e counts batem com o drawer", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-json-content-${Date.now()}`;
    const reason = "timeout";
    const from = "2025-01-01";
    const to = "2025-12-31";
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvps=50&bgcsvreason=${encodeURIComponent(reason)}` +
      `&bgcsvfrom=${encodeURIComponent(from)}&bgcsvto=${encodeURIComponent(to)}`;

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    // Snapshot do que o drawer expõe hoje (chips por reason).
    const chipData = await page
      .locator('[data-testid="bg-csv-job-agg-reason-chip"]')
      .evaluateAll((els) =>
        els.map((el) => ({
          reason: el.getAttribute("data-reason") ?? el.textContent?.trim() ?? "",
          count: Number(el.getAttribute("data-count") ?? "0"),
        })),
      );
    const expectedFails = new Map<string, number>();
    for (const c of chipData) if (c.reason) expectedFails.set(c.reason, c.count);

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-testid="bg-csv-job-agg-export-summary-json"]').click(),
    ]);
    expect(dl.suggestedFilename()).toMatch(/\.json$/i);

    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const raw = await readFile(p, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const s = JSON.stringify(parsed);

    // Intervalo + reason + jobId presentes no arquivo.
    expect(s).toContain(jobId);
    expect(s).toContain(from);
    expect(s).toContain(to);
    expect(s.toLowerCase()).toContain(reason);

    // Contagens agregadas.
    const flat = parsed as { countsByStatus?: unknown; failsByReason?: unknown };
    const wrapped = parsed as {
      summary?: { countsByStatus?: unknown; failsByReason?: unknown };
    };
    const counts = (flat.countsByStatus ?? wrapped.summary?.countsByStatus) as
      | Record<string, number>
      | undefined;
    const fails = (flat.failsByReason ?? wrapped.summary?.failsByReason) as
      | Record<string, number>
      | undefined;

    expect(counts, "countsByStatus deve existir").toBeDefined();
    expect(fails, "failsByReason deve existir").toBeDefined();

    // Reasons exibidos no drawer devem bater 1:1 com o JSON.
    for (const [k, v] of expectedFails) {
      expect(fails?.[k] ?? 0, `failsByReason[${k}]`).toBe(v);
    }
    expect(Object.keys(fails ?? {}).length).toBe(expectedFails.size);

    // URL preservada.
    const after = new URL(page.url());
    expect(after.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(after.searchParams.get("bgcsvreason")).toBe(reason);
    expect(after.searchParams.get("bgcsvfrom")).toBe(from);
    expect(after.searchParams.get("bgcsvto")).toBe(to);
  });
});
