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

test.describe("/admin/fiscal-sefaz — variações inválidas do deep-link", () => {
  const cases: Array<{ name: string; query: string; expectBanner: boolean }> = [
    { name: "deliveryId ausente (só onlyErrors inválido)", query: "?onlyErrors=maybe", expectBanner: true },
    { name: "deliveryId vazio", query: "?deliveryId=", expectBanner: true },
    { name: "deliveryId só com espaços", query: "?deliveryId=%20%20%20", expectBanner: true },
    { name: "deliveryIdMode fora do enum", query: "?deliveryIdMode=weird", expectBanner: true },
    { name: "onlyErrors fora do tipo esperado", query: "?onlyErrors=sim", expectBanner: true },
    { name: "deliveryId longo (>128 chars)", query: `?deliveryId=${"a".repeat(200)}`, expectBanner: true },
    { name: "combinação de todos inválidos", query: "?deliveryId=<x>&deliveryIdMode=xx&onlyErrors=xx", expectBanner: true },
  ];

  for (const c of cases) {
    test(`banner + estado seguro + URL limpa — ${c.name}`, async ({ page }) => {
      await loginAdmin(page);
      await page.goto(`${BASE}/admin/fiscal-sefaz${c.query}`);
      if (c.expectBanner) {
        await expect(page.getByTestId("fiscal-deeplink-error")).toBeVisible({ timeout: 5000 });
        await expect(page.getByTestId("fiscal-deeplink-rule")).toBeVisible();
      }
      // URL limpa (search vazia) após restore.
      await expect.poll(() => new URL(page.url()).search).toBe("");
      // Inputs em estado seguro.
      await expect(page.getByTestId("fiscal-log-delivery")).toHaveValue("");
      await expect(page.getByTestId("fiscal-log-only-errors")).not.toBeChecked();
    });
  }

  test("botão 'Voltar aos filtros padrão' restaura URL/inputs sem efeitos colaterais", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin/fiscal-sefaz?deliveryId=<script>&deliveryIdMode=weird&onlyErrors=maybe`);
    const banner = page.getByTestId("fiscal-deeplink-error");
    await expect(banner).toBeVisible({ timeout: 5000 });

    // Captura estado do painel de tendências antes do reset (não deve ser afetado).
    const trendBefore = await page.locator("body").innerText();

    await page.getByTestId("fiscal-deeplink-reset").click();

    await expect(banner).toHaveCount(0);
    await expect(page.getByTestId("fiscal-log-delivery")).toHaveValue("");
    await expect(page.getByTestId("fiscal-log-only-errors")).not.toBeChecked();
    await expect.poll(() => new URL(page.url()).search).toBe("");

    // Página continua renderizando o mesmo layout (tendências ainda presentes).
    const trendAfter = await page.locator("body").innerText();
    // Sanity: não navegou para outra rota nem quebrou a UI.
    expect(page.url()).toContain("/admin/fiscal-sefaz");
    expect(trendAfter.length).toBeGreaterThan(Math.floor(trendBefore.length * 0.5));
  });
});

test.describe("/admin/fiscal-sefaz — schema estável de CSV/JSON", () => {
  const TEST_CSV_COLS = [
    "created_at", "environment", "endpoint", "ok", "status_code",
    "latency_ms", "delivery_id", "job_id", "detail",
  ];

  test("CSV segue header canônico (inclui delivery_id sempre)", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin/fiscal-sefaz`);
    await page.getByTestId("fiscal-log-delivery").waitFor();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("fiscal-export-test-csv").click(),
    ]);
    const path = await download.path();
    const fs = await import("node:fs/promises");
    const content = await fs.readFile(path!, "utf8");
    const header = content.split("\n")[0].split(",");
    for (const col of TEST_CSV_COLS) expect(header).toContain(col);
  });

  test("CSV com onlyErrors=true respeita nome e mantém schema", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin/fiscal-sefaz?onlyErrors=true`);
    await page.getByTestId("fiscal-log-only-errors").waitFor();
    await expect(page.getByTestId("fiscal-log-only-errors")).toBeChecked();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("fiscal-export-test-csv").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/only-errors/);
    const path = await download.path();
    const fs = await import("node:fs/promises");
    const content = await fs.readFile(path!, "utf8");
    const [header, ...rows] = content.split("\n");
    for (const col of TEST_CSV_COLS) expect(header).toContain(col);
    // Se houver linhas de dados, `ok` deve ser 'false' (onlyErrors).
    for (const row of rows.filter(Boolean).slice(0, 5)) {
      const cells = row.split(",");
      const okIdx = header.split(",").indexOf("ok");
      expect(["false", '"false"']).toContain(cells[okIdx]);
    }
  });

  test("JSON com deliveryId inexistente devolve array vazio bem formado", async ({ page }) => {
    await loginAdmin(page);
    const bogus = `zzz-${Date.now()}-nao-existe`;
    await page.goto(`${BASE}/admin/fiscal-sefaz?deliveryId=${bogus}&deliveryIdMode=exact`);
    await page.getByTestId("fiscal-log-delivery").waitFor();
    await expect(page.getByTestId("fiscal-log-delivery")).toHaveValue(bogus);

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("fiscal-export-test-json").click(),
    ]);
    const path = await download.path();
    const fs = await import("node:fs/promises");
    const parsed = JSON.parse(await fs.readFile(path!, "utf8"));
    expect(Array.isArray(parsed)).toBe(true);
    // deliveryId inexistente → nenhuma linha ou apenas linhas com match exato.
    for (const row of parsed) {
      expect(row).toHaveProperty("delivery_id");
      if (row.delivery_id != null) expect(row.delivery_id).toBe(bogus);
    }
  });
});
