/**
 * E2E — presets de filtros do drawer persistem em localStorage, sobrevivem
 * ao reload e, ao aplicar, atualizam URL + UI do drawer coerentemente.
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

test.describe("bg-csv — presets do drawer persistem e aplicam corretamente", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("salvar → reload → aplicar preset atualiza URL e UI", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-preset-${Date.now()}`;
    const presetName = `preset-${Date.now()}`;

    // Injeta preset direto no localStorage (evita interagir com prompt nativo).
    await page.goto(`${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    await page.evaluate((name) => {
      const preset = {
        name,
        from: "2025-06-01",
        to: "2025-06-30",
        reasons: ["timeout"],
        pageSize: 25,
      };
      window.localStorage.setItem("bg-csv-drawer-presets", JSON.stringify([preset]));
    }, presetName);

    // Reload — preset deve sobreviver.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    const applyBtn = page.locator('[data-testid="bg-csv-job-agg-preset-apply"]').first();
    await expect(applyBtn).toBeVisible();
    await applyBtn.click();

    // UI reflete os valores do preset.
    await expect(page.locator('[data-testid="bg-csv-job-agg-from"]')).toHaveValue("2025-06-01");
    await expect(page.locator('[data-testid="bg-csv-job-agg-to"]')).toHaveValue("2025-06-30");
    await expect(page.locator('[data-testid="bg-csv-job-agg-page-size"]')).toHaveValue("25");

    // URL reflete os filtros aplicados.
    await expect.poll(() => {
      const u = new URL(page.url());
      return {
        from: u.searchParams.get("bgcsvfrom"),
        to: u.searchParams.get("bgcsvto"),
        ps: u.searchParams.get("bgcsvps"),
        reason: u.searchParams.get("bgcsvreason"),
      };
    }, { timeout: 5_000 }).toEqual({
      from: "2025-06-01",
      to: "2025-06-30",
      ps: "25",
      reason: "timeout",
    });
  });
});
