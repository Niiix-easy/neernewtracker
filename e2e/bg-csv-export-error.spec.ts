/**
 * E2E — o drawer/painel de histórico deve exibir uma mensagem de erro
 * clara quando o export via `shareBgCsv` falhar (ex.: 500/permissão negada)
 * e NÃO disparar download de arquivo inválido.
 *
 * Estratégia: interceptamos a chamada do server function `shareBgCsv`
 * (rota gerada pelo TanStack Start contendo `shareBgCsv`) e devolvemos
 * `500 Internal Server Error`. O botão `bg-csv-share` chama esse fn e,
 * quando falha, dispara `toast.error("Falha ao gerar link seguro", …)`
 * — sem nenhum download.
 *
 * Requer credenciais admin (`TEST_ADMIN_EMAIL` / `TEST_ADMIN_PASSWORD`).
 * Sem elas, o spec é pulado (mesmo padrão de `auth.setup.ts`).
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

test.describe("bg-csv history — export com erro (500/permissão)", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("mostra toast de erro e não baixa arquivo quando shareBgCsv falha", async ({ page }) => {
    await loginAdmin(page);

    // Intercepta o server function `shareBgCsv` e responde 500.
    await page.route(/shareBgCsv/i, async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "permission_denied" }),
      });
    });

    await page.goto(`${BASE}/admin/audit-sensitive`, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-history-panel"]')).toBeVisible({ timeout: 10_000 });

    // Precisa de uma linha para acionar o botão de share.
    const firstRow = page.locator('[data-testid="bg-csv-history-row"]').first();
    test.skip(!(await firstRow.count()), "sem histórico local para testar share");

    // Nenhum download deve ocorrer — falha em 1.5s = sucesso.
    let downloaded = false;
    page.on("download", () => { downloaded = true; });

    await firstRow.locator('[data-testid="bg-csv-share"]').first().click();

    // Toast do sonner: role="status" com o texto esperado.
    await expect(page.getByText(/Falha ao gerar link seguro/i)).toBeVisible({ timeout: 5_000 });

    // Espera uma janela curta para garantir que nenhum download foi disparado.
    await page.waitForTimeout(1_500);
    expect(downloaded, "não deve baixar arquivo quando o export falha").toBe(false);
  });
});
