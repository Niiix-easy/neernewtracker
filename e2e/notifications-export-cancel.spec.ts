/**
 * E2E — /notificacoes/export/$jobId: cancelamento de job em execução.
 *
 * Fluxo: cria um export assíncrono, cancela enquanto está running,
 * confirma que o status vira "canceled", que o download fica indisponível,
 * e que "Reenviar" cria um job novo que reativa o download.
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

  await page.getByTestId("export-format").selectOption("csv");
  await page.getByTestId("export-create").click();
  const row = page.getByTestId("export-row").first();
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.getByRole("link", { name: /abrir/i }).click();

  await expect(page.getByTestId("export-status")).toHaveText(/running/i, { timeout: 5_000 });
  await page.getByTestId("export-cancel").click();
  await expect(page.getByTestId("export-status")).toHaveText(/canceled/i, { timeout: 10_000 });

  // Download não deve estar disponível quando cancelado.
  await expect(page.getByTestId("export-download")).toHaveCount(0);

  // Reenviar cria job novo e navega — o novo job eventualmente disponibiliza download.
  await page.getByTestId("export-retry").click();
  await page.waitForURL(/\/notificacoes\/export\//);
  await expect(page.getByTestId("export-status")).toHaveText(/(running|done)/i, { timeout: 5_000 });
  await expect(page.getByTestId("export-status")).toHaveText(/done/i, { timeout: 30_000 });
  await expect(page.getByTestId("export-download")).toBeVisible();
});
