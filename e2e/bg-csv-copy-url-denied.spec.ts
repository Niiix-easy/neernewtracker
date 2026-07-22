/**
 * E2E — clipboard negado ao copiar URL do drawer.
 *
 * Sem permissão de clipboard, o handler `copyDrawerUrl` deve mostrar
 * feedback de erro (toast) e NÃO alterar drawer, URL, intervalo,
 * selected reason ou focusJobId.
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

test.describe("bg-csv — copiar URL com clipboard negado", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("mostra erro e mantém drawer/URL/filtros intactos", async ({ page, context }) => {
    // Garantia extra: revoga permissões de clipboard para este origin.
    await context.clearPermissions();

    await loginAdmin(page);

    const jobId = `e2e-copy-denied-${Date.now()}`;
    const reason = "timeout";
    const from = "2025-03-01";
    const to = "2025-03-31";
    const start =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvps=25&bgcsvreason=${encodeURIComponent(reason)}` +
      `&bgcsvfrom=${from}&bgcsvto=${to}`;

    await page.goto(start, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    const urlBefore = page.url();

    // Força navigator.clipboard.writeText a rejeitar (permissão negada).
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: () => Promise.reject(new DOMException("NotAllowedError", "NotAllowedError")),
          readText:  () => Promise.reject(new DOMException("NotAllowedError", "NotAllowedError")),
        },
      });
    });

    await page.locator('[data-testid="bg-csv-job-agg-copy-url"]').click();

    // Feedback de erro (toast/sonner ou aria-live).
    await expect(page.getByText(/(falha|erro).*copiar/i).first()).toBeVisible({ timeout: 5_000 });

    // Drawer permanece aberto e filtros intactos.
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible();
    await expect(page.locator('[data-testid="bg-csv-job-agg-page-size"]')).toHaveValue("25");
    await expect(page.locator('[data-testid="bg-csv-job-agg-from"]')).toHaveValue(from);
    await expect(page.locator('[data-testid="bg-csv-job-agg-to"]')).toHaveValue(to);

    // URL não muda.
    expect(page.url()).toBe(urlBefore);
    const u = new URL(page.url());
    expect(u.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(u.searchParams.get("bgcsvreason")).toBe(reason);
    expect(u.searchParams.get("bgcsvps")).toBe("25");
    expect(u.searchParams.get("bgcsvfrom")).toBe(from);
    expect(u.searchParams.get("bgcsvto")).toBe(to);
  });
});
