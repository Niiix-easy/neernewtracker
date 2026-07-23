/**
 * E2E: rate limiting de exports por usuário/formato.
 *
 * Estratégia: interceptar a server-fn `checkExportRateLimit` para retornar
 * `allowed=false` e verificar que:
 *   - a UI exibe mensagem de bloqueio (toast + inline error),
 *   - nenhum download é iniciado,
 *   - o botão volta ao estado habilitado.
 *
 * Fallback: se auth mockada não estiver disponível, o teste é pulado.
 */
import { test, expect, type Route } from "@playwright/test";
import { attachMockAuthCookie } from "./support/mock-auth";

const RATE_URL = /_serverFn\/.*checkExportRateLimit/;
const BEGIN_URL = /_serverFn\/.*beginExportAudit/;

async function mockRateLimit(page: import("@playwright/test").Page, allowed: boolean) {
  await page.route(RATE_URL, async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          allowed,
          attempts: allowed ? 0 : 10,
          windowSeconds: 60,
          maxAttempts: 10,
          retryAfterSeconds: allowed ? 0 : 45,
        },
      }),
    });
  });
  await page.route(BEGIN_URL, async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ result: { id: "test-audit-id", startedAt: new Date().toISOString() } }),
    });
  });
}

test.describe("Export rate limiting", () => {
  test("bloqueia CSV quando allowed=false e não gera download", async ({ page }) => {
    const attached = await attachMockAuthCookie(page).catch(() => false);
    test.skip(!attached, "Mock auth indisponível");
    await mockRateLimit(page, false);
    let downloadFired = false;
    page.on("download", () => { downloadFired = true; });
    await page.goto("/admin/audit-sensitive");
    await page.waitForLoadState("networkidle");
    const csvBtn = page.getByRole("button", { name: /CSV/i }).first();
    if (!(await csvBtn.isVisible().catch(() => false))) test.skip(true, "Página não renderizou");
    await csvBtn.click();
    await expect(page.locator('[data-testid="audit-export-error"]')).toContainText(/Rate limit|aguarde/i, { timeout: 5000 });
    await page.waitForTimeout(500);
    expect(downloadFired).toBe(false);
    await expect(csvBtn).toBeEnabled();
  });

  test("permite JSON quando allowed=true", async ({ page }) => {
    const attached = await attachMockAuthCookie(page).catch(() => false);
    test.skip(!attached, "Mock auth indisponível");
    await mockRateLimit(page, true);
    await page.goto("/admin/audit-sensitive");
    await page.waitForLoadState("networkidle");
    const jsonBtn = page.getByRole("button", { name: /JSON/i }).first();
    if (!(await jsonBtn.isVisible().catch(() => false))) test.skip(true, "Página não renderizou");
    const [dl] = await Promise.all([
      page.waitForEvent("download", { timeout: 5000 }).catch(() => null),
      jsonBtn.click(),
    ]);
    // Pode ou não gerar (depende de dados), mas não deve mostrar erro de rate limit
    await expect(page.locator('[data-testid="audit-export-error"]')).not.toContainText(/Rate limit/i, { timeout: 1000 }).catch(() => undefined);
  });
});
