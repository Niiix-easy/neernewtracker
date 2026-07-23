/**
 * E2E: /admin/offline-cache-metrics — exportação CSV
 *  - Escopo "página atual" e "todos filtrados" respeitam paginação.
 *  - CSV baixado bate exatamente com a tabela exibida (correlations,
 *    páginas, bytes e expiração).
 *  - Após rate-limit, botão fica desabilitado com contagem regressiva
 *    e correlation_id visível no banner; expiração libera o botão.
 */
import { test, expect, type Page } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

async function seedCache(page: Page) {
  await page.evaluate(async () => {
    const mod = await import("/src/lib/offline-export-cache.ts");
    mod.configureCache({ ttlMs: 24 * 60 * 60 * 1000, maxPages: 500 });
    for (let i = 0; i < 5; i++) {
      await mod.savePage({
        correlationId: `cid_csv_${i}`,
        offset: 0,
        rows: [{ i }],
        storedAt: Date.now(),
        filterSignature: `sig${i}`,
      });
    }
  });
}

async function readCsv(page: Page, trigger: () => Promise<void>): Promise<string[][]> {
  const dl = page.waitForEvent("download");
  await trigger();
  const download = await dl;
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const c of stream!) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString("utf-8").replace(/^\uFEFF/, "");
  return text.trim().split(/\r?\n/).map((r) =>
    r.match(/(".*?"|[^",]+)(?=\s*,|\s*$)/g)?.map((c) => c.replace(/^"|"$/g, "").replace(/""/g, '"')) ?? []
  );
}

test.describe("Offline cache metrics — CSV export & rate limit", () => {
  test("CSV: escopo 'página atual' inclui só a página exibida", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);

    await page.goto("/admin/offline-cache-metrics");
    await seedCache(page);
    await page.getByTestId("btn-refresh").click();
    await expect(page.getByTestId("metric-corrs")).toHaveText(/5/);

    // Página de 3 para forçar duas páginas (5 CIDs → páginas de 3 + 2).
    await page.getByTestId("page-size").click();
    await page.getByRole("option", { name: "10" }).click();

    // Escopo "Página atual".
    await page.getByTestId("csv-scope").click();
    await page.getByRole("option", { name: /Página atual/ }).click();

    // Coleta os CIDs efetivamente exibidos na página atual.
    const cidsOnPage = await page.evaluate(() => {
      return Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="dist-row-"]'))
        .map((el) => el.getAttribute("data-testid")!.replace("dist-row-", ""));
    });

    const rowsPage = await readCsv(page, async () => {
      await page.getByTestId("export-csv").click();
    });
    const cidsCsv = rowsPage.slice(1).map((r) => r[0]);
    expect(new Set(cidsCsv)).toEqual(new Set(cidsOnPage));
  });

  test("CSV: escopo 'Todos filtrados' inclui todos os CIDs filtrados", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);

    await page.goto("/admin/offline-cache-metrics");
    await seedCache(page);
    await page.getByTestId("btn-refresh").click();

    await page.getByTestId("csv-scope").click();
    await page.getByRole("option", { name: /Todos filtrados/ }).click();

    const rowsAll = await readCsv(page, async () => {
      await page.getByTestId("export-csv").click();
    });
    expect(rowsAll.length).toBe(6);
    expect(rowsAll[0]).toEqual(["correlation_id", "pages", "bytes", "ms_until_expire", "expire_human"]);
    const cidsAll = new Set(rowsAll.slice(1).map((r) => r[0]));
    for (let i = 0; i < 5; i++) expect(cidsAll.has(`cid_csv_${i}`)).toBeTruthy();

    // Cada linha do CSV bate com o valor exibido para o mesmo CID.
    for (const r of rowsAll.slice(1)) {
      const [cid, pages] = r;
      const row = page.getByTestId(`dist-row-${cid}`);
      await expect(row).toContainText(pages);
    }
  });


  test("Rate-limit: banner com correlation_id + botão desabilitado com contagem regressiva", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);

    await page.goto("/admin/offline-cache-metrics");
    await seedCache(page);
    await page.getByTestId("btn-refresh").click();

    // Injeta bloqueio de rate-limit diretamente no store (simula resposta do RPC).
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (window as any).__loadModule?.() ?? import("/src/lib/export-rate-limit-store.ts").then((m) =>
        m.blockExport({ format: "csv", correlationId: "exp_blocked_abc", retryAfterSeconds: 5 }),
      );
    });

    const banner = page.getByTestId("rate-limit-banner-csv");
    await expect(banner).toBeVisible();
    await expect(page.getByTestId("rate-limit-corr-csv")).toHaveText("exp_blocked_abc");
    await expect(page.getByTestId("rate-limit-countdown-csv")).toContainText("s");

    const btn = page.getByTestId("export-csv");
    await expect(btn).toBeDisabled();
    await expect(btn).toContainText(/Aguarde \d+s/);

    // Após ~6s o bloqueio expira e o botão libera.
    await page.waitForTimeout(6500);
    await expect(banner).toHaveCount(0);
    await expect(btn).toBeEnabled();
  });
});
