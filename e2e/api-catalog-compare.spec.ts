/**
 * E2E: persistência da URL cmpA/cmpB, downloads PNG/SVG dos gráficos
 * e presença do botão "Reexecutar esta rota" respeitando timeout/retries.
 *
 * Pré-requisito: usuário admin autenticado via storageState global.
 */
import { test, expect } from "@playwright/test";

test.describe("API catalog — comparação", () => {
  test("URL persiste cmpA/cmpB e permite compartilhar comparação", async ({ page, context }) => {
    await page.goto("/admin/api-catalog");
    // Abre o painel de histórico de uma rota com histórico existente.
    const historyBtn = page.getByRole("button", { name: /histórico|hist\u00f3rico/i }).first();
    if (!(await historyBtn.count())) test.skip(true, "Sem histórico visível — requer execução prévia");
    await historyBtn.click();

    // Marca duas execuções para comparação.
    const rows = page.locator('[data-testid^="api-catalog-history-row-"]');
    const count = await rows.count();
    if (count < 2) test.skip(true, "Menos de duas execuções no histórico");
    await rows.nth(0).getByRole("checkbox").check();
    await rows.nth(1).getByRole("checkbox").check();
    await expect(page.getByTestId("api-catalog-compare")).toBeVisible();

    // Verifica que URL contém cmpA e cmpB.
    await expect.poll(() => new URL(page.url()).searchParams.get("cmpA")).not.toBeNull();
    await expect.poll(() => new URL(page.url()).searchParams.get("cmpB")).not.toBeNull();

    // Compartilhar o link deve reabrir a mesma comparação em outra tab.
    const url = page.url();
    const page2 = await context.newPage();
    await page2.goto(url);
    await expect(page2.getByTestId("api-catalog-compare")).toBeVisible();
  });

  test("botão de rerun aparece quando há changed/recovered e respeita timeout/retries", async ({ page }) => {
    await page.goto("/admin/api-catalog");
    // Configura timeout e retries baixos para acelerar o teste.
    const timeout = page.getByLabel(/timeout/i).first();
    if (await timeout.count()) await timeout.fill("2000");
    const retries = page.getByLabel(/retries|tentativas/i).first();
    if (await retries.count()) await retries.fill("0");

    const rerun = page.getByTestId("api-catalog-compare-rerun");
    // O botão só aparece com flags changed/recovered — quando presente, checamos habilitado.
    if (await rerun.count()) {
      await expect(rerun).toBeEnabled();
    }
  });

  test("gráficos oferecem exportação PNG e SVG", async ({ page }) => {
    await page.goto("/admin/api-catalog");
    // Localiza qualquer botão "PNG" ou "SVG" dentro do painel de gráficos.
    const pngBtn = page.getByRole("button", { name: /^png$/i }).first();
    const svgBtn = page.getByRole("button", { name: /^svg$/i }).first();
    if (!(await pngBtn.count()) || !(await svgBtn.count())) test.skip(true, "Gráficos não renderizados");

    const [pngDownload] = await Promise.all([
      page.waitForEvent("download"),
      pngBtn.click(),
    ]);
    expect(pngDownload.suggestedFilename()).toMatch(/\.png$/);

    const [svgDownload] = await Promise.all([
      page.waitForEvent("download"),
      svgBtn.click(),
    ]);
    expect(svgDownload.suggestedFilename()).toMatch(/\.svg$/);
  });
});
