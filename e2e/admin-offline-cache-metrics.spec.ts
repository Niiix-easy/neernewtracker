/**
 * E2E: /admin/offline-cache-metrics
 *  - Totais de páginas/bytes/correlations aparecem
 *  - Distribuição por correlação renderiza uma linha por CID
 *  - Itens com expiração <24h aparecem na lista de "expiring-list"
 *  - Bloqueio para não-admin, acesso liberado para admin
 */
import { test, expect, type Page } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

async function seedCache(page: Page) {
  await page.evaluate(async () => {
    const mod = await import("/src/lib/offline-export-cache.ts");
    mod.configureCache({ ttlMs: 60 * 60 * 1000 /* 1h → força "expira <24h" */, maxPages: 500 });
    await mod.savePage({
      correlationId: "cid_metric_A", offset: 0, rows: [{ a: 1 }, { a: 2 }],
      storedAt: Date.now(), filterSignature: "sigA",
    });
    await mod.savePage({
      correlationId: "cid_metric_A", offset: 100, rows: [{ a: 3 }],
      storedAt: Date.now(), filterSignature: "sigA",
    });
    await mod.savePage({
      correlationId: "cid_metric_B", offset: 0, rows: [{ b: 1 }],
      storedAt: Date.now(), filterSignature: "sigB",
    });
  });
}

test.describe("Offline cache metrics", () => {
  test("admin: totais, distribuição e itens expirando", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);

    // Precisa carregar um origin para o IndexedDB antes de semear
    await page.goto("/admin/offline-cache-metrics");
    await seedCache(page);
    await page.getByRole("button", { name: /Atualizar/i }).click();

    // Cards de totais
    await expect(page.getByTestId("metric-pages")).toHaveText(/3/);
    const bytes = await page.getByTestId("metric-bytes").textContent();
    expect(bytes).toMatch(/\d/);
    expect(bytes).toMatch(/B|KB|MB/);
    await expect(page.getByTestId("metric-corrs")).toHaveText(/2/);

    // Distribuição por correlação (uma linha por CID)
    await expect(page.getByTestId("dist-row-cid_metric_A")).toBeVisible();
    await expect(page.getByTestId("dist-row-cid_metric_B")).toBeVisible();

    // TTL curto → tudo aparece na lista "expira em <24h"
    await expect(page.getByTestId("expiring-list")).toBeVisible();
    await expect(page.getByTestId("expiring-list")).toContainText("cid_metric_A");
    await expect(page.getByTestId("expiring-list")).toContainText("cid_metric_B");
  });

  test("não-admin: bloqueado por role guard", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page, { role: "user" });

    await page.goto("/admin/offline-cache-metrics");
    // Nenhum métrico aparece — role guard esconde a tela (useRequireRole retorna null)
    await expect(page.getByTestId("metric-pages")).toHaveCount(0);
    await expect(page.getByTestId("metric-corrs")).toHaveCount(0);
  });
});
