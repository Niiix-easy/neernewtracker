/**
 * E2E — /admin/apis: exportação CSV do relatório de uptime.
 *
 * Valida que os mesmos filtros de provedor e tipo de evento aplicados na
 * UI são propagados ao CSV gerado. Semeia histórico local determinístico
 * com falhas em stripe_webhook (down/timeout) e sucesso em stripe_checkout
 * para garantir que o filtro por provedor efetivamente restringe o arquivo.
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

async function seedHistory(page: Page) {
  await page.addInitScript(() => {
    const now = Date.now();
    const mk = (status: string, latencyMs: number, offsetMin: number, detail?: string) => ({
      ts: now - offsetMin * 60_000, status, latencyMs, detail,
    });
    const history = {
      stripe_webhook: [
        mk("down", 1500, 5, "timeout"),
        mk("down", 1600, 4, "timeout"),
        mk("down", 1700, 3, "error 500"),
        mk("ok", 220, 2),
      ],
      stripe_checkout: [
        mk("ok", 180, 5),
        mk("ok", 210, 4),
        mk("ok", 195, 3),
      ],
    };
    window.localStorage.setItem(
      "neertracker.admin.apis.history",
      JSON.stringify(history),
    );
  });
}

async function selectByTestId(page: Page, testid: string, optionText: RegExp) {
  await page.getByTestId(testid).click();
  await page.getByRole("option", { name: optionText }).click();
}

test.describe("/admin/apis — export CSV com filtros", () => {
  test("CSV respeita filtro de provedor e tipo de evento", async ({ page }) => {
    await loginAdmin(page);
    await seedHistory(page);
    await page.goto(`${BASE}/admin/apis`);

    await selectByTestId(page, "apis-pdf-provider", /Stripe Webhook/i);
    await selectByTestId(page, "apis-pdf-event", /PDF · timeout/i);

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 15_000 }),
      page.getByTestId("apis-export-csv").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/nertracker-uptime-.*\.csv$/);

    const path = await download.path();
    expect(path).toBeTruthy();
    const { readFileSync } = await import("node:fs");
    const raw = readFileSync(path!, "utf-8").replace(/^\uFEFF/, "");

    // Cabeçalhos de metadados devem refletir os filtros escolhidos.
    expect(raw).toMatch(/# Provedores,.*stripe_webhook/);
    expect(raw).toMatch(/# Eventos,.*timeout/);

    // Apenas o provedor filtrado deve aparecer no corpo (Stripe Webhook),
    // nunca o Stripe Checkout que ficou fora do filtro.
    expect(raw).toContain("Stripe Webhook");
    expect(raw).not.toContain("Stripe Checkout");

    // O resumo deve conter uma linha `resumo,Stripe Webhook,...`.
    expect(raw).toMatch(/resumo,Stripe Webhook,/);
  });
});
