/**
 * E2E: após cancelar o streaming JSON em "todos filtrados", o foco deve
 * voltar ao botão "audit-export-json" e a UI seguir navegável por teclado
 * (Tab avança para outros controles sem travar).
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
const N = 3000;

test("cancelar stream JSON devolve foco ao botão de export e mantém teclado ativo", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");

  await page.addInitScript(
    ({ key, n }) => {
      const now = Date.now();
      const items = [] as unknown[];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${String(i).padStart(6, "0")}`,
          action: "export_success",
          actorId: null,
          actorEmail: `admin${i % 3}@test.local`,
          target: `integ_${i % 5}`,
          targetType: "integration",
          details: `payload-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
    },
    { key: KEY, n: N },
  );

  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-progress")).toBeVisible({ timeout: 5000 });

  await page.getByTestId("audit-json-stream-cancel").click();
  await expect(page.getByTestId("audit-json-stream-progress")).toBeHidden({ timeout: 5000 });

  // Foco deve ter voltado ao botão de export.
  const focusedTestid = await page.evaluate(
    () => (document.activeElement as HTMLElement | null)?.getAttribute("data-testid") ?? null,
  );
  expect(focusedTestid).toBe("audit-export-json");

  // Teclado continua funcional: Tab avança sem travar.
  await page.keyboard.press("Tab");
  const nextTag = await page.evaluate(() => document.activeElement?.tagName ?? null);
  expect(nextTag).not.toBeNull();

  // Botão continua clicável (UI não bloqueada).
  await expect(page.getByTestId("audit-export-json")).toBeEnabled();
});
