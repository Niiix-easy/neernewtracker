/**
 * E2E — quando o usuário não tem permissão para exportar, o drawer
 * deve BLOQUEAR a exportação (nenhum download) e exibir uma mensagem
 * de erro visível dentro do próprio drawer (não apenas um toast).
 *
 * Sinalizamos a permissão via `localStorage["bg-csv-export-forbidden"] = "1"`,
 * que o painel lê antes de gerar qualquer arquivo (CSV/JSON/PDF).
 *
 * Verifica:
 *  1. Cliques em Resumo CSV / JSON / PDF não disparam download.
 *  2. O drawer mostra o banner `bg-csv-job-agg-export-error` com
 *     texto amigável e `role="alert"`.
 *  3. O botão "fechar" no banner remove a mensagem.
 *  4. Também restaura o URL (`?bgcsvjob=`) e mantém o drawer aberto.
 *
 * Requer credenciais admin. Sem elas, o spec é pulado.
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

test.describe("bg-csv job drawer — export bloqueado por permissão", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("mostra erro no drawer e não baixa arquivos quando bloqueado", async ({ page, context }) => {
    // Sinaliza a proibição ANTES do bundle rodar em qualquer página nova.
    await context.addInitScript(() => {
      try { window.localStorage.setItem("bg-csv-export-forbidden", "1"); } catch { /* noop */ }
    });

    await loginAdmin(page);

    const jobId = `perm-denied-${Date.now()}`;
    await page.goto(
      `${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.locator('[data-testid="bg-csv-history-panel"]')).toBeVisible({ timeout: 10_000 });
    const drawer = page.locator('[data-testid="bg-csv-job-agg-drawer"]');
    await expect(drawer).toBeVisible({ timeout: 5_000 });

    let downloaded = false;
    page.on("download", () => { downloaded = true; });

    const banner = page.locator('[data-testid="bg-csv-job-agg-export-error"]');
    const buttons = [
      "bg-csv-job-agg-export-summary-csv",
      "bg-csv-job-agg-export-summary-json",
      "bg-csv-job-agg-export-summary-pdf",
    ] as const;

    for (const tid of buttons) {
      const btn = page.locator(`[data-testid="${tid}"]`);
      // Alguns botões ficam disabled quando `summary.total === 0`; nesse caso,
      // o gate ainda assim se aplica se o botão for clicável.
      if (await btn.isEnabled()) {
        await btn.click();
        await expect(banner).toBeVisible({ timeout: 2_000 });
        await expect(banner).toHaveAttribute("role", "alert");
        await expect(banner).toContainText(/permissão|permission/i);
        // Fecha e re-testa o próximo botão.
        await page.locator('[data-testid="bg-csv-job-agg-export-error-dismiss"]').click();
        await expect(banner).toBeHidden();
      }
    }

    await page.waitForTimeout(700);
    expect(downloaded, "nenhum download deve ocorrer com export bloqueado").toBe(false);

    // Drawer segue aberto e URL preserva `?bgcsvjob=`.
    await expect(drawer).toBeVisible();
    expect(new URL(page.url()).searchParams.get("bgcsvjob")).toBe(jobId);
  });
});
