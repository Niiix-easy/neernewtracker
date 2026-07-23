/**
 * E2E: acessibilidade dos banners de erro JSON e CSV — valida
 * aria-describedby, aria-live, aria-atomic, role="alert" e foco
 * inicial no botão "Tentar novamente", nos cenários de falha do
 * streaming e de fallback (dataset pequeno). Cobre também navegação
 * por teclado até o botão "Fechar".
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";

async function seed(page: Page, n: number, kind: "json" | "csv") {
  await page.addInitScript(({ key, n, kind }) => {
    const now = Date.now();
    const items = [] as unknown[];
    for (let i = 0; i < n; i++) {
      items.push({
        id: `corr_${i}`,
        action: "export_success",
        actorId: null,
        actorEmail: "admin@test.local",
        target: "integ",
        targetType: "integration",
        details: `p-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
    (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = kind;
  }, { key: KEY, n, kind });
}

async function assertBannerA11y(page: Page, kind: "json" | "csv") {
  const banner = page.getByTestId(`audit-${kind}-stream-error`);
  await expect(banner).toBeVisible({ timeout: 10_000 });
  await expect(banner).toHaveAttribute("role", "alert");
  await expect(banner).toHaveAttribute("aria-live", "assertive");
  await expect(banner).toHaveAttribute("aria-atomic", "true");
  await expect(banner).toHaveAttribute("aria-describedby", `audit-${kind}-stream-error-desc`);
  const descId = await banner.getAttribute("aria-describedby");
  const desc = page.locator(`#${descId}`);
  await expect(desc).toBeVisible();

  // Botão retry autoenviou o foco e tem aria-describedby apontando ao desc.
  const retry = page.getByTestId(`audit-${kind}-stream-retry`);
  await expect(retry).toHaveAttribute("aria-describedby", `audit-${kind}-stream-error-desc`);
  await expect.poll(
    async () => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? ""),
    { timeout: 3000 },
  ).toBe(`audit-${kind}-stream-retry`);

  // Tab avança para o botão Fechar (dismiss).
  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "");
  expect(["audit-" + kind + "-stream-error-copy", "audit-" + kind + "-stream-error-dismiss"]).toContain(focused);
}

for (const kind of ["json", "csv"] as const) {
  test(`${kind}: banner de erro no fluxo streaming — ARIA + foco`, async ({ page }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    // Dataset grande → caminho streaming.
    await seed(page, 800, kind);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();
    await page.getByTestId(`audit-export-${kind}`).click();
    await assertBannerA11y(page, kind);
  });

  test(`${kind}: banner de erro no fallback (dataset pequeno) — ARIA + foco`, async ({ page }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    // Dataset pequeno → caminho síncrono (fallback), mesmo erro.
    await seed(page, 50, kind);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();
    await page.getByTestId(`audit-export-${kind}`).click();
    await assertBannerA11y(page, kind);
  });
}

test("sucesso do streaming: nenhum banner de erro é anunciado", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await page.addInitScript(({ key }) => {
    const now = Date.now();
    const items = [] as unknown[];
    for (let i = 0; i < 300; i++) {
      items.push({
        id: `corr_${i}`,
        action: "export_success",
        actorId: null,
        actorEmail: "admin@test.local",
        target: "integ",
        targetType: "integration",
        details: `p-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
  }, { key: KEY });

  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  const dl = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-json").click();
  await dl;

  await expect(page.getByTestId("audit-json-stream-error")).toHaveCount(0);
  await expect(page.getByTestId("audit-csv-stream-error")).toHaveCount(0);
});
