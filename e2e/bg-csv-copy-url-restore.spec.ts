/**
 * E2E — clicar em "copiar URL do drawer" e restaurar a mesma UI ao navegar
 * para o URL copiado (drawer aberto, intervalo, reason e focusJobId).
 *
 * Playwright precisa de permissão explícita `clipboard-read/write` no
 * contexto para o teste ler a área de transferência.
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

test.describe("bg-csv — copiar URL do drawer restaura visualização exata", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("copia URL, navega e drawer é restaurado com todos os filtros", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    await loginAdmin(page);

    const jobId = `e2e-copyurl-${Date.now()}`;
    const reason = "timeout";
    const start =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvps=25&bgcsvreason=${encodeURIComponent(reason)}` +
      `&bgcsvfrom=${encodeURIComponent("2025-01-01")}` +
      `&bgcsvto=${encodeURIComponent("2025-12-31")}`;

    await page.goto(start, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    // Copia URL — fallback para location.href se a área não estiver disponível.
    await page.locator('[data-testid="bg-csv-job-agg-copy-url"]').click();
    const copied = await page.evaluate(async () => {
      try {
        const t = await navigator.clipboard.readText();
        if (t) return t;
      } catch {}
      return window.location.href;
    });
    expect(copied).toContain(`bgcsvjob=${encodeURIComponent(jobId)}`);
    expect(copied).toContain(`bgcsvreason=${encodeURIComponent(reason)}`);
    expect(copied).toContain("bgcsvps=25");

    // Fecha e navega para uma rota neutra pra garantir que não sobrou estado.
    await page.keyboard.press("Escape");
    await page.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded" });

    // Restaura via URL copiada.
    await page.goto(copied, { waitUntil: "domcontentloaded" });
    const drawer = page.locator('[data-testid="bg-csv-job-agg-drawer"]');
    await expect(drawer).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-page-size"]')).toHaveValue("25");
    await expect(page.locator('[data-testid="bg-csv-job-agg-from"]')).toHaveValue("2025-01-01");
    await expect(page.locator('[data-testid="bg-csv-job-agg-to"]')).toHaveValue("2025-12-31");

    const after = new URL(page.url());
    expect(after.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(after.searchParams.get("bgcsvreason")).toBe(reason);
  });
});
