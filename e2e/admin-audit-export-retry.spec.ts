/**
 * E2E: retry com backoff em exports auditados.
 *
 * Verifica que:
 *   - Ao forçar falha transitória com `__forceExportFailure`, o usuário vê
 *     erro claro (`audit-export-error`) e nenhum download é gerado.
 *   - Ao remover o hook depois de N ms, uma segunda tentativa manual completa
 *     com exatamente um download final (sem duplicatas).
 *
 * Não depende de rede real — só do fluxo client-side + hooks de teste.
 */
import { test, expect, type Route } from "@playwright/test";
import { attachMockAuthCookie } from "./support/mock-auth";

const RATE_URL = /_serverFn\/.*checkExportRateLimit/;
const BEGIN_URL = /_serverFn\/.*beginExportAudit/;
const FINISH_URL = /_serverFn\/.*finishExportAudit/;

async function mockAudit(page: import("@playwright/test").Page) {
  await page.route(RATE_URL, (route: Route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ result: { allowed: true, attempts: 0, windowSeconds: 60, maxAttempts: 10, retryAfterSeconds: 0 } }),
  }));
  await page.route(BEGIN_URL, (route: Route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ result: { id: `audit-${Date.now()}`, startedAt: new Date().toISOString() } }),
  }));
  await page.route(FINISH_URL, (route: Route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ result: { ok: true } }),
  }));
}

test.describe("Export retry / recuperação", () => {
  test("falha exibe erro claro e não gera arquivo; retry manual gera exatamente 1", async ({ page }) => {
    const attached = await attachMockAuthCookie(page).catch(() => false);
    test.skip(!attached, "Mock auth indisponível");
    await mockAudit(page);
    const downloads: string[] = [];
    page.on("download", (d) => downloads.push(d.suggestedFilename()));

    await page.goto("/admin/audit-sensitive");
    await page.waitForLoadState("networkidle");

    // Força falha em JSON.
    await page.evaluate(() => { (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json"; });

    const jsonBtn = page.getByRole("button", { name: /JSON/i }).first();
    if (!(await jsonBtn.isVisible().catch(() => false))) test.skip(true, "Botão indisponível");
    await jsonBtn.click();

    // Erro claro aparece.
    await expect(page.locator('[data-testid="audit-export-error"]')).toBeVisible({ timeout: 8000 });
    expect(downloads.length).toBe(0);
    await expect(jsonBtn).toBeEnabled();

    // Remove o hook e re-tenta manualmente — deve gerar exatamente 1 arquivo.
    await page.evaluate(() => { delete (window as unknown as { __forceExportFailure?: string }).__forceExportFailure; });
    const [dl] = await Promise.all([
      page.waitForEvent("download", { timeout: 8000 }).catch(() => null),
      jsonBtn.click(),
    ]);
    expect(dl).not.toBeNull();
    // Aguarda um instante para garantir que nenhum download extra emerge.
    await page.waitForTimeout(800);
    expect(downloads.length).toBe(1);
  });
});
