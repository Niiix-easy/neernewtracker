/**
 * E2E — Resumo JSON com falha simulada 500.
 *
 * Complementa `bg-csv-summary-json-error.spec.ts` (que injeta erro via
 * monkey-patch em `URL.createObjectURL`). Aqui, forçamos a falha via
 * `page.route(...).fulfill({ status: 500 })` em qualquer endpoint que a
 * UI eventualmente chame e, adicionalmente, monkey-patcheamos o `Blob`
 * JSON para garantir o cenário mesmo quando o export é 100% client-side.
 *
 * Valida:
 *  - UI mostra mensagem de erro
 *  - nenhum download é disparado
 *  - o próprio botão e os demais botões de export voltam ao estado normal
 *    (sem aria-busy=true, novamente habilitados)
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

test.describe("bg-csv — Resumo JSON: falha 500 simulada", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("mostra erro, não baixa arquivo e libera botões", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-json-500-${Date.now()}`;
    await page.goto(
      `${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}&bgcsvps=25`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    // Intercepta qualquer POST relacionado a export/summary e responde 500.
    await page.route(/summary|shareBgCsv|export/i, async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "internal_error", code: "E_500" }),
        });
      } else {
        await route.continue();
      }
    });

    // Garante falha mesmo em export client-side.
    await page.evaluate(() => {
      const orig = URL.createObjectURL.bind(URL);
      // @ts-expect-error monkey-patch pro teste
      URL.createObjectURL = (b: Blob) => {
        if (b && typeof b.type === "string" && /json/i.test(b.type)) {
          throw new Error("http_500_simulated");
        }
        return orig(b);
      };
    });

    let downloaded = false;
    page.on("download", () => { downloaded = true; });

    const btnJson = page.locator('[data-testid="bg-csv-job-agg-export-summary-json"]');
    const btnCsv = page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]');
    const btnPdf = page.locator('[data-testid="bg-csv-job-agg-export-summary-pdf"]');
    await btnJson.click().catch(() => { /* pode rejeitar via handler */ });

    await expect(
      page.getByText(/(falha|erro).*(export|resumo|json|gerar)/i).first(),
    ).toBeVisible({ timeout: 5_000 });

    await page.waitForTimeout(1_000);
    expect(downloaded, "não deve baixar arquivo quando a resposta é 500").toBe(false);

    await expect(btnJson).not.toHaveAttribute("aria-busy", "true");
    await expect(btnJson).toBeEnabled();
    await expect(btnCsv).toBeEnabled();
    await expect(btnPdf).toBeEnabled();
  });
});
