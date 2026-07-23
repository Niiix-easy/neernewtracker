/**
 * E2E: botão "Copiar ID" no banner de erro do export copia o correlationId
 * para a área de transferência e anuncia o resultado em região aria-live.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";

async function seed(page: Page, kind: "json" | "csv") {
  await page.addInitScript(
    ({ key, kind }) => {
      const now = Date.now();
      const items = [] as unknown[];
      for (let i = 0; i < 250; i++) {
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
      // Stub de clipboard para ambientes sem permissão.
      const store: { text: string } = { text: "" };
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (t: string) => {
            store.text = t;
          },
          readText: async () => store.text,
        },
      });
      (window as unknown as { __clipboardStore?: typeof store }).__clipboardStore = store;
    },
    { key: KEY, kind },
  );
}

async function bannerCorrelation(page: Page, testid: string): Promise<string> {
  const raw = await page.getByTestId(testid).innerText();
  const m = raw.match(/correlationId=([\w:-]+)/);
  expect(m).not.toBeNull();
  return m![1];
}

for (const kind of ["json", "csv"] as const) {
  test(`Copiar ID (${kind}): copia correlationId e anuncia via aria-live`, async ({ page, browserName }) => {
    // Chromium é suficiente para clipboard stub; outros usam o mesmo caminho.
    void browserName;
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await seed(page, kind);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    await page.getByTestId(`audit-export-${kind}`).click();
    await expect(page.getByTestId(`audit-${kind}-stream-error`)).toBeVisible({ timeout: 10_000 });

    const id = await bannerCorrelation(page, `audit-${kind}-stream-error-correlation`);

    const status = page.getByTestId(`audit-${kind}-stream-copy-status`);
    await expect(status).toHaveAttribute("aria-live", "polite");
    await expect(status).toHaveAttribute("role", "status");

    await page.getByTestId(`audit-${kind}-stream-error-copy`).click();

    // Feedback aria-live é atualizado.
    await expect(status).toContainText(id, { timeout: 3000 });

    // Clipboard recebeu o mesmo id.
    const copied = await page.evaluate(
      () =>
        (window as unknown as { __clipboardStore?: { text: string } }).__clipboardStore?.text ?? "",
    );
    expect(copied).toBe(id);
  });
}
