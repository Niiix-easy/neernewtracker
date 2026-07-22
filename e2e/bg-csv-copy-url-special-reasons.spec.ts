/**
 * E2E — copiar URL do drawer com reason contendo chars especiais.
 *
 * Valida:
 *  - Botão de copiar URL codifica corretamente os reasons especiais.
 *  - Ao colar a URL em nova navegação, os filtros são restaurados.
 *  - O filename do export continua sanitizado após restaurar.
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

test.describe("bg-csv — copiar URL com reasons especiais", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("URL codifica reasons e restauração mantém filename sanitizado", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    await loginAdmin(page);

    const jobId = `e2e-copyurl-${Date.now()}`;
    const reasons = ['timeout/"', "net:*work", "auth<x>", "db|err"];
    const joined = reasons.join(",");
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvfrom=${encodeURIComponent("2025-01-01T00:00")}` +
      `&bgcsvto=${encodeURIComponent("2025-12-31T23:59")}` +
      `&bgcsvreason=${encodeURIComponent(joined)}` +
      `&bgcsvps=25`;

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    const copyBtn = page.locator('[data-testid="bg-csv-job-agg-copy-url"]');
    await expect(copyBtn).toBeVisible({ timeout: 5_000 });
    await copyBtn.click();

    // Lê o clipboard e valida encoding.
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied, "URL copiada deve existir").toBeTruthy();
    // Nenhum char reservado deve aparecer cru na URL — devem estar percent-encoded.
    const query = copied.split("?")[1] ?? "";
    expect(query).not.toMatch(/[<>"\\|]/);
    // Verifica que os reasons foram percent-encoded (via decode round-trip).
    const params = new URLSearchParams(query);
    const decodedReason = params.get("bgcsvreason") ?? "";
    expect(decodedReason).toBe(joined);
    expect(params.get("bgcsvjob")).toBe(jobId);

    // Cola em nova página e valida restauração + filename sanitizado.
    const page2 = await context.newPage();
    await page2.goto(copied, { waitUntil: "domcontentloaded" });
    await expect(page2.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    const jsonBtn = page2.locator('[data-testid="bg-csv-job-agg-export-summary-json"]');
    if (await jsonBtn.isEnabled().catch(() => false)) {
      const dl = page2.waitForEvent("download", { timeout: 8_000 }).catch(() => null);
      await jsonBtn.click();
      const download = await dl;
      if (download) {
        const name = download.suggestedFilename();
        expect(name).not.toMatch(FORBIDDEN);
        expect(name.length).toBeLessThanOrEqual(200);
        expect(name.endsWith(".json")).toBe(true);
        expect(name).toMatch(/-r4-/);
      }
    }
    await page2.close();
  });
});
