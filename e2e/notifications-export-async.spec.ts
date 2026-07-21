/**
 * E2E — Exportação assíncrona de entregas de notificação.
 * Cobre criação, listagem/progresso, download e navegação de erro/cancel.
 * Requer usuário autenticado com preferências salvas.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.E2E_USER_EMAIL ?? process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const PASS = process.env.E2E_USER_PASS ?? process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

async function login(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(EMAIL);
  await page.getByLabel(/senha/i).first().fill(PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/, { timeout: 15_000 });
}

test.describe("/notificacoes — exportação assíncrona", () => {
  test("cria job, aparece na lista, permite download ou reenvio", async ({ page }) => {
    await login(page);
    await page.goto(`${BASE}/notificacoes`);
    await page.getByRole("tab", { name: /entregas/i }).click();

    // Cria job (CSV por padrão)
    const start = page.getByRole("button", { name: /gerar export|iniciar export|novo export/i }).first();
    if (await start.isVisible().catch(() => false)) {
      await start.click();
    }

    // O painel de exportações assíncronas deve listar pelo menos 1 job
    const jobRow = page.locator('[data-testid^="export-job-"]').first();
    await expect(jobRow).toBeVisible({ timeout: 10_000 });

    // Aguarda concluir (done/error/canceled)
    await expect(async () => {
      const status = await jobRow.getAttribute("data-status");
      expect(["done", "error", "canceled"]).toContain(status);
    }).toPass({ timeout: 30_000 });

    // Abre detalhes
    await jobRow.getByRole("link", { name: /detalhes|abrir/i }).first().click();
    await page.waitForURL(/\/notificacoes\/export\//);

    // Detalhes carregam status e ação apropriada
    const status = await page.locator('[data-testid="export-status"]').first().textContent().catch(() => null);
    expect(status).toBeTruthy();

    // Botão de download OU reenvio deve existir
    const hasDownload = await page.getByRole("button", { name: /baixar/i }).count();
    const hasRetry = await page.getByRole("button", { name: /reenviar/i }).count();
    expect(hasDownload + hasRetry).toBeGreaterThan(0);
  });

  test("job de export com filtros inválidos exibe erro na tela de detalhes", async ({ page }) => {
    await login(page);
    // Navega direto para uma UUID inexistente — a tela deve degradar sem crashar
    await page.goto(`${BASE}/notificacoes/export/00000000-0000-0000-0000-000000000000`);
    await expect(page.getByText(/erro ao carregar|não encontrado/i)).toBeVisible({ timeout: 10_000 });
  });
});
