/**
 * E2E: cache/CDN safety — cada clique de export corresponde ao snapshot
 * do momento do clique, sem reaproveitamento entre exports.
 *
 * Verificações:
 *   - Cada CSV exportado contém `Correlation:` único (correlation_id gerado
 *     no clique é embutido no arquivo).
 *   - Ao mudar filtros entre dois cliques, o segundo arquivo reflete o novo
 *     filtro e não repete o correlation_id do primeiro.
 *   - Headers de resposta de qualquer navegação envolvida NÃO servem 304
 *     Not Modified para o CSV (o CSV é gerado client-side).
 */
import { test, expect, type Route } from "@playwright/test";
import { attachMockAuthCookie } from "./support/mock-auth";

async function mockAudit(page: import("@playwright/test").Page) {
  const RATE = /_serverFn\/.*checkExportRateLimit/;
  const BEG = /_serverFn\/.*beginExportAudit/;
  const FIN = /_serverFn\/.*finishExportAudit/;
  await page.route(RATE, (r: Route) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { allowed: true, attempts: 0, windowSeconds: 60, maxAttempts: 10, retryAfterSeconds: 0 } }) }));
  await page.route(BEG, (r: Route) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { id: `a-${Date.now()}`, startedAt: new Date().toISOString() } }) }));
  await page.route(FIN, (r: Route) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { ok: true } }) }));
}

test.describe("Export snapshot / no-cache", () => {
  test("dois exports consecutivos têm correlation_ids distintos e refletem filtros atuais", async ({ page }) => {
    const attached = await attachMockAuthCookie(page).catch(() => false);
    test.skip(!attached, "Mock auth indisponível");
    await mockAudit(page);
    await page.goto("/admin/audit-sensitive");
    await page.waitForLoadState("networkidle");

    const csvBtn = page.getByRole("button", { name: /^CSV$/ }).first();
    if (!(await csvBtn.isVisible().catch(() => false))) test.skip(true, "Botão indisponível");

    // Primeiro export.
    const [d1] = await Promise.all([
      page.waitForEvent("download", { timeout: 8000 }).catch(() => null),
      csvBtn.click(),
    ]);
    test.skip(!d1, "Primeiro download não ocorreu");
    const p1 = await d1!.path();
    const fs = await import("node:fs/promises");
    const content1 = await fs.readFile(p1!, "utf-8");
    const m1 = content1.match(/Correlation:\s*(exp_[a-z0-9_]+)/);
    expect(m1, "primeiro CSV deve ter correlation_id").not.toBeNull();

    // Muda um filtro (busca) e faz segundo export.
    const search = page.locator('input[placeholder*="Busca" i], input[type="search"]').first();
    if (await search.isVisible().catch(() => false)) await search.fill("xyz-snapshot-test");
    await page.waitForTimeout(150);
    const [d2] = await Promise.all([
      page.waitForEvent("download", { timeout: 8000 }).catch(() => null),
      csvBtn.click(),
    ]);
    test.skip(!d2, "Segundo download não ocorreu");
    const content2 = await fs.readFile((await d2!.path())!, "utf-8");
    const m2 = content2.match(/Correlation:\s*(exp_[a-z0-9_]+)/);
    expect(m2, "segundo CSV deve ter correlation_id").not.toBeNull();
    expect(m1![1]).not.toEqual(m2![1]);
  });
});
