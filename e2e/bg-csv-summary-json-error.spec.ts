/**
 * E2E — Resumo JSON com falha no endpoint (500).
 *
 * O export do Resumo JSON é 100% client-side (compõe o Blob a partir do
 * estado do drawer). Para simular "falha no endpoint" sem depender de
 * infra, injetamos um erro no `Blob`/`URL.createObjectURL` via patch de
 * runtime — o handler do botão deve capturar, exibir toast/erro na UI
 * e não baixar arquivo. Após o erro, os botões devem voltar ao estado
 * normal (sem `aria-busy`).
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

test.describe("bg-csv — Resumo JSON com falha 500", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("mostra erro, não baixa arquivo e libera botões", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-json-fail-${Date.now()}`;
    await page.goto(
      `${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}&bgcsvps=25`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });

    // Intercepta qualquer server-fn de summary/share e responde 500 —
    // cobre variantes que possam bater no backend.
    await page.route(/summary|shareBgCsv|export/i, async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "internal_error" }),
        });
      } else {
        await route.continue();
      }
    });

    // Patch client-side: força createObjectURL a estourar para o próximo
    // Blob JSON. Assim garantimos o cenário de falha mesmo que o export
    // seja totalmente client-side.
    await page.evaluate(() => {
      const orig = URL.createObjectURL.bind(URL);
      // @ts-expect-error monkey-patch pro teste
      URL.createObjectURL = (b: Blob) => {
        if (b && typeof b.type === "string" && /json/i.test(b.type)) {
          throw new Error("simulated_export_failure");
        }
        return orig(b);
      };
    });

    let downloaded = false;
    page.on("download", () => { downloaded = true; });

    const btn = page.locator('[data-testid="bg-csv-job-agg-export-summary-json"]');
    await btn.click().catch(() => { /* pode rejeitar via handler */ });

    // Feedback de erro visível (toast do sonner ou banner interno).
    await expect(
      page.getByText(/(falha|erro).*(export|resumo|json|gerar)/i).first(),
    ).toBeVisible({ timeout: 5_000 });

    await page.waitForTimeout(1_000);
    expect(downloaded, "não deve baixar arquivo quando o export falha").toBe(false);

    // Botões voltam ao estado normal.
    await expect(btn).not.toHaveAttribute("aria-busy", "true");
    await expect(btn).toBeEnabled();
    await expect(page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]')).toBeEnabled();
    await expect(page.locator('[data-testid="bg-csv-job-agg-export-summary-pdf"]')).toBeEnabled();
  });
});
