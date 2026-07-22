/**
 * E2E — excluir preset do drawer: some após reload; aplicar outro preset
 * atualiza URL + UI corretamente.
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

test.describe("bg-csv — exclusão de preset do drawer", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("excluir preset persiste após reload; aplicar outro atualiza URL + UI", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-preset-del-${Date.now()}`;
    const keep = `keep-${Date.now()}`;
    const drop = `drop-${Date.now()}`;

    await page.goto(`${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    // Injeta 2 presets — vamos remover o `drop` pela UI.
    await page.evaluate(({ keep, drop }) => {
      const presets = [
        { name: drop,  from: "2025-01-01", to: "2025-01-31", reasons: ["timeout"], pageSize: 25 },
        { name: keep,  from: "2025-06-01", to: "2025-06-30", reasons: ["network"], pageSize: 50 },
      ];
      window.localStorage.setItem("bg-csv-drawer-presets", JSON.stringify(presets));
    }, { keep, drop });

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    // Localiza a linha do preset `drop` e clica no × (delete). O painel
    // usa data-preset-name para identificar cada item e um botão de delete
    // dedicado (`bg-csv-job-agg-preset-delete`).
    const dropRow = page.locator(`[data-preset-name="${drop}"]`).first();
    if (await dropRow.count()) {
      await dropRow.locator('[data-testid="bg-csv-job-agg-preset-delete"]').click();
    } else {
      // Fallback: primeiro botão × dentro do container que contém o texto.
      const container = page.getByText(drop, { exact: false }).first();
      await container.locator("xpath=ancestor::*[self::li or self::div][1]")
        .getByRole("button", { name: /×|excluir|remover|delete/i }).first().click();
    }

    // Reload — o preset removido não deve reaparecer.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    const stored = await page.evaluate(() =>
      window.localStorage.getItem("bg-csv-drawer-presets") ?? "[]",
    );
    const parsed = JSON.parse(stored) as Array<{ name: string }>;
    expect(parsed.some((p) => p.name === drop)).toBe(false);
    expect(parsed.some((p) => p.name === keep)).toBe(true);

    await expect(page.getByText(drop, { exact: false })).toHaveCount(0);
    await expect(page.getByText(keep, { exact: false }).first()).toBeVisible();

    // Aplicar o preset restante — URL e UI refletem os valores.
    const applyBtn = page.locator('[data-testid="bg-csv-job-agg-preset-apply"]').first();
    await applyBtn.click();

    await expect(page.locator('[data-testid="bg-csv-job-agg-from"]')).toHaveValue("2025-06-01");
    await expect(page.locator('[data-testid="bg-csv-job-agg-to"]')).toHaveValue("2025-06-30");
    await expect(page.locator('[data-testid="bg-csv-job-agg-page-size"]')).toHaveValue("50");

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
      ps: "50",
      reason: "network",
    });
  });
});
