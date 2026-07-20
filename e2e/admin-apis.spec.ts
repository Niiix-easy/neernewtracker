/**
 * E2E — /admin/apis: timeline de incidentes, reexecução manual em tempo real
 * e cancelamento durante a execução.
 *
 * Semeia histórico local com falhas repetidas para que a timeline
 * renderize incidentes de forma determinística, sem depender de
 * quedas reais das integrações.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

async function seedIncidentHistory(page: Page) {
  await page.addInitScript(() => {
    const now = Date.now();
    const bad = Array.from({ length: 4 }, (_, i) => ({
      ts: now - (4 - i) * 60_000,
      status: "down",
      latencyMs: 1200,
    }));
    const history = { stripe_webhook: bad };
    window.localStorage.setItem(
      "neertracker.admin.apis.history",
      JSON.stringify(history),
    );
  });
}

test.describe("/admin/apis — timeline & reexecução", () => {
  test("timeline de incidentes lista falhas repetidas e permite abrir modal", async ({ page }) => {
    await loginAdmin(page);
    await seedIncidentHistory(page);
    await page.goto(`${BASE}/admin/apis`);

    await expect(page.getByRole("heading", { name: /Timeline de incidentes/i }))
      .toBeVisible({ timeout: 15_000 });

    const rerunBtn = page.getByTestId("incident-rerun-stripe_webhook").first();
    await expect(rerunBtn).toBeVisible();
    await rerunBtn.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByTestId("incident-rerun-status")).toContainText(/Aguardando/i);
  });

  test("fluxo completo de reexecução manual atinge estado Concluído", async ({ page }) => {
    await loginAdmin(page);
    await seedIncidentHistory(page);
    await page.goto(`${BASE}/admin/apis`);

    await page.getByTestId("incident-rerun-stripe_webhook").first().click();
    await page.getByTestId("incident-rerun-confirm").click();

    // Status muda para Executando… e converge para Concluído.
    await expect(page.getByTestId("incident-rerun-status"))
      .toContainText(/Executando|Concluído/i, { timeout: 5_000 });
    await expect(page.getByTestId("incident-rerun-status"))
      .toContainText(/Concluído/i, { timeout: 20_000 });
  });

  test("cancelar reexecução em andamento marca o status como Cancelado", async ({ page }) => {
    await loginAdmin(page);
    await seedIncidentHistory(page);
    await page.goto(`${BASE}/admin/apis`);

    await page.getByTestId("incident-rerun-stripe_webhook").first().click();
    await page.getByTestId("incident-rerun-confirm").click();
    const cancel = page.getByTestId("incident-rerun-cancel");
    await expect(cancel).toBeVisible({ timeout: 5_000 });
    await cancel.click();
    await expect(page.getByTestId("incident-rerun-status"))
      .toContainText(/Cancelado/i, { timeout: 5_000 });
  });

  test("badge de SSE aparece e botão de cancelar global mostra durante execução", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin/apis`);
    await expect(page.getByTestId("apis-sse-badge")).toBeVisible();
    await page.getByTestId("apis-refresh").click();
    // Cancel button aparece somente enquanto running=true.
    await expect(page.getByTestId("apis-cancel")).toBeVisible({ timeout: 5_000 });
  });

  test("exportação PDF é acionável sem erro", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin/apis`);
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 15_000 }),
      page.getByTestId("apis-export-pdf").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/nertracker-uptime-.*\.pdf$/);
  });
});
