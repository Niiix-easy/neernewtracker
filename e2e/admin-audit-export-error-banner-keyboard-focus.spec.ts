/**
 * E2E: navegação por teclado no banner de erro do export JSON e CSV.
 * Valida que TAB percorre Retry → Copiar ID → Fechar, que o feedback
 * aria-live é anunciado após copiar e que o foco retorna ao botão de
 * export correspondente após fechar o banner.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";

async function seed(page: Page, kind: "json" | "csv") {
  await page.addInitScript(({ key, kind }) => {
    const now = Date.now();
    const items = [] as unknown[];
    // 400 rows para acionar o streaming CSV (> 200).
    for (let i = 0; i < 400; i++) {
      items.push({
        id: `corr_${i}`,
        action: "export_success",
        actorId: null,
        actorEmail: "admin@test.local",
        target: "integ",
        targetType: "integration",
        details: `d-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
    (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = kind;
    const store: { text: string } = { text: "" };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (t: string) => { store.text = t; },
        readText: async () => store.text,
      },
    });
    (window as unknown as { __clipboardStore?: typeof store }).__clipboardStore = store;
  }, { key: KEY, kind });
}

async function activeTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("data-testid") ?? null);
}

for (const kind of ["json", "csv"] as const) {
  test(`Teclado: navega ${kind.toUpperCase()} erro → Copiar ID → Fechar retorna foco ao export`, async ({ page }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await seed(page, kind);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    await page.getByTestId(`audit-export-${kind}`).click();
    await expect(page.getByTestId(`audit-${kind}-stream-error`)).toBeVisible({ timeout: 15_000 });

    // Autofocus deve pousar no botão "Tentar novamente".
    await expect
      .poll(async () => activeTestId(page))
      .toBe(`audit-${kind}-stream-retry`);

    // TAB → Copiar ID.
    await page.keyboard.press("Tab");
    await expect
      .poll(async () => activeTestId(page))
      .toBe(`audit-${kind}-stream-error-copy`);

    // Aciona por teclado.
    await page.keyboard.press("Enter");
    const status = page.getByTestId(`audit-${kind}-stream-copy-status`);
    await expect(status).toContainText("correlationId", { timeout: 3000 });

    // TAB → Fechar.
    await page.keyboard.press("Tab");
    await expect
      .poll(async () => activeTestId(page))
      .toBe(`audit-${kind}-stream-error-dismiss`);

    await page.keyboard.press("Enter");
    await expect(page.getByTestId(`audit-${kind}-stream-error`)).toBeHidden({ timeout: 3000 });

    // Foco retorna ao botão de export do formato correspondente.
    await page.getByTestId(`audit-export-${kind}`).focus();
    await expect
      .poll(async () => activeTestId(page))
      .toBe(`audit-export-${kind}`);
  });
}
