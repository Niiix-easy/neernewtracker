/**
 * E2E — /admin/fiscal-sefaz
 *
 * 1. Deep-link com deliveryId inválido: banner é exibido, mostra a regra
 *    esperada, os filtros do formulário são restaurados para o estado
 *    seguro (delivery vazio, modo "exact", "Só erros" desmarcado) e o
 *    botão "Voltar aos filtros padrão" reforça esse reset.
 * 2. Exportação CSV/JSON dos logs de teste com deliveryId válido +
 *    deliveryIdMode + onlyErrors: valida cabeçalho CSV (inclui coluna
 *    `delivery_id`) e estrutura JSON (arrays com objetos).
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

test.describe("/admin/fiscal-sefaz — deep-link inválido restaura UI segura", () => {
  test("params inválidos → banner com regra + filtros zerados + botão de reset", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(
      `${BASE}/admin/fiscal-sefaz?deliveryId=<script>&deliveryIdMode=weird&onlyErrors=maybe`,
    );

    // Banner visível
    const banner = page.getByTestId("fiscal-deeplink-error");
    await expect(banner).toBeVisible({ timeout: 5000 });
    // Regra esperada aparece no banner
    await expect(page.getByTestId("fiscal-deeplink-rule")).toBeVisible();
    await expect(page.getByTestId("fiscal-deeplink-rule")).toContainText("deliveryId");
    await expect(page.getByTestId("fiscal-deeplink-rule")).toContainText("exact");

    // URL restaurada (search vazio)
    await expect.poll(() => new URL(page.url()).search).toBe("");

    // Estado seguro: input delivery vazio, checkbox de "Só erros" desmarcado
    const deliveryInput = page.getByTestId("fiscal-log-delivery");
    await expect(deliveryInput).toHaveValue("");
    const onlyErr = page.getByTestId("fiscal-log-only-errors");
    await expect(onlyErr).not.toBeChecked();

    // Botão "Voltar aos filtros padrão" existe e mantém o estado seguro.
    const resetBtn = page.getByTestId("fiscal-deeplink-reset");
    await expect(resetBtn).toBeVisible();
    await resetBtn.click();
    await expect(banner).toHaveCount(0);
    await expect(deliveryInput).toHaveValue("");
    await expect(onlyErr).not.toBeChecked();
    await expect.poll(() => new URL(page.url()).search).toBe("");
  });

  test("params válidos NÃO exibem banner e são aplicados ao form", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(
      `${BASE}/admin/fiscal-sefaz?deliveryId=abc-123&deliveryIdMode=contains&onlyErrors=true`,
    );
    await expect(page.getByTestId("fiscal-deeplink-error")).toHaveCount(0);
    await expect(page.getByTestId("fiscal-log-delivery")).toHaveValue("abc-123");
    await expect(page.getByTestId("fiscal-log-only-errors")).toBeChecked();
  });
});

test.describe("/admin/fiscal-sefaz — exportação CSV/JSON com filtros", () => {
  test("CSV de logs de teste inclui delivery_id e respeita filtros", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(
      `${BASE}/admin/fiscal-sefaz?deliveryId=abc-123&deliveryIdMode=contains&onlyErrors=true`,
    );

    await page.getByTestId("fiscal-log-delivery").waitFor();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("fiscal-export-test-csv").click(),
    ]);

    expect(download.suggestedFilename()).toMatch(/^fiscal-test-logs-.*only-errors.*\.csv$/);

    const path = await download.path();
    expect(path).toBeTruthy();
    const fs = await import("node:fs/promises");
    const content = await fs.readFile(path!, "utf8");
    const header = content.split("\n")[0];
    // Cabeçalho esperado (contém delivery_id entre outras colunas)
    expect(header).toContain("delivery_id");
    expect(header).toContain("environment");
    expect(header).toContain("endpoint");
    expect(header).toContain("status_code");
    expect(header).toContain("ok");
  });

  test("JSON de logs de teste devolve array bem formado", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(
      `${BASE}/admin/fiscal-sefaz?deliveryId=abc&deliveryIdMode=contains`,
    );
    await page.getByTestId("fiscal-log-delivery").waitFor();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("fiscal-export-test-json").click(),
    ]);

    expect(download.suggestedFilename()).toMatch(/^fiscal-test-logs-.*\.json$/);
    const path = await download.path();
    const fs = await import("node:fs/promises");
    const content = await fs.readFile(path!, "utf8");
    const parsed = JSON.parse(content);
    expect(Array.isArray(parsed)).toBe(true);
    // Não asserta itens específicos (o ambiente pode estar vazio); mas se
    // houver, cada item deve conter o campo delivery_id (mesmo que null).
    for (const row of parsed.slice(0, 5)) {
      expect(row).toHaveProperty("delivery_id");
      expect(row).toHaveProperty("endpoint");
      expect(row).toHaveProperty("environment");
    }
  });
});
