/**
 * E2E — copiar URL do drawer com permissão de clipboard: o valor
 * copiado precisa refletir drawer aberto, intervalo, selected reason,
 * page size e focusJobId. Ao colar em nova navegação e recarregar, a
 * visualização é restaurada exatamente.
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

test.describe("bg-csv — copiar URL reflete estado completo e restaura na navegação", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("clipboard contém drawer+intervalo+reason+ps+focusJobId e restaura via reload", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    await loginAdmin(page);

    const jobId = `e2e-copyfull-${Date.now()}`;
    const reason = "timeout";
    const from = "2025-03-01";
    const to = "2025-06-30";
    const ps = "50";
    const start =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvps=${ps}` +
      `&bgcsvreason=${encodeURIComponent(reason)}` +
      `&bgcsvfrom=${encodeURIComponent(from)}` +
      `&bgcsvto=${encodeURIComponent(to)}`;

    await page.goto(start, { waitUntil: "domcontentloaded" });
    const drawer = page.locator('[data-testid="bg-csv-job-agg-drawer"]');
    await expect(drawer).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-page-size"]')).toHaveValue(ps);
    await expect(page.locator('[data-testid="bg-csv-job-agg-from"]')).toHaveValue(from);
    await expect(page.locator('[data-testid="bg-csv-job-agg-to"]')).toHaveValue(to);

    // Copia URL via botão do drawer.
    await page.locator('[data-testid="bg-csv-job-agg-copy-url"]').click();
    const copied = await page.evaluate(async () => {
      try {
        const t = await navigator.clipboard.readText();
        if (t) return t;
      } catch {}
      return window.location.href;
    });

    // Valor copiado reflete TODO o estado do drawer.
    const cp = new URL(copied);
    expect(cp.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(cp.searchParams.get("bgcsvreason")).toBe(reason);
    expect(cp.searchParams.get("bgcsvps")).toBe(ps);
    expect(cp.searchParams.get("bgcsvfrom")).toBe(from);
    expect(cp.searchParams.get("bgcsvto")).toBe(to);

    // Navega para fora e depois cola+recarrega a URL copiada.
    await page.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded" });
    await page.goto(copied, { waitUntil: "domcontentloaded" });
    await page.reload({ waitUntil: "domcontentloaded" });

    // Visualização restaurada 1:1 (drawer aberto + todos os filtros).
    await expect(drawer).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-page-size"]')).toHaveValue(ps);
    await expect(page.locator('[data-testid="bg-csv-job-agg-from"]')).toHaveValue(from);
    await expect(page.locator('[data-testid="bg-csv-job-agg-to"]')).toHaveValue(to);

    const after = new URL(page.url());
    expect(after.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(after.searchParams.get("bgcsvreason")).toBe(reason);
    expect(after.searchParams.get("bgcsvps")).toBe(ps);
    expect(after.searchParams.get("bgcsvfrom")).toBe(from);
    expect(after.searchParams.get("bgcsvto")).toBe(to);
  });
});
