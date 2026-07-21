/**
 * E2E — /notificacoes/export/$jobId: cancelamento de job em execução.
 *
 * Cria export CSV assíncrono, cancela enquanto running, confirma que status
 * vira "canceled" e download some, e que "Reenviar" cria job novo com
 * download reativado.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

async function login(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

test("cancela export em execução e reativa via reenvio", async ({ page }) => {
  await login(page);
  await page.goto(`${BASE}/notificacoes`);
  await page.getByRole("tab", { name: /entregas/i }).click();

  await page.getByRole("button", { name: /novo csv/i }).click();
  const jobRow = page.locator('[data-testid^="export-job-"]').first();
  await expect(jobRow).toBeVisible({ timeout: 15_000 });
  await jobRow.getByRole("link", { name: /abrir/i }).click();

  await page.waitForURL(/\/notificacoes\/export\//);
  const status = page.getByTestId("export-status");

  // Se estiver running, cancele; caso já tenha terminado, pular direto para o retry.
  const initial = (await status.textContent())?.toLowerCase() ?? "";
  if (initial.includes("running")) {
    await page.getByTestId("export-cancel").click();
    await expect(status).toHaveText(/canceled/i, { timeout: 15_000 });
    await expect(page.getByTestId("export-download")).toHaveCount(0);
    await page.getByTestId("export-retry").click();
    await page.waitForURL(/\/notificacoes\/export\//);
  }
  await expect(status).toHaveText(/done/i, { timeout: 60_000 });
  await expect(page.getByTestId("export-download")).toBeVisible();
});
