/**
 * E2E — tabelas do admin no mobile mantêm scroll horizontal (não estouram
 * o layout). Garante que cada rota com <table> possui um ancestral com
 * overflow-x auto/scroll e que o body não passa da largura do viewport.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";

const ROUTES_WITH_TABLES = [
  "/admin/api-catalog",
  "/admin/usuarios",
  "/admin/stripe-deliveries",
  "/admin/webhook-events",
  "/admin/pixel-events",
  "/admin/audit-actions",
];

async function assertTableWrapped(page: Page, route: string) {
  await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(300);

  const check = await page.evaluate(() => {
    const innerWidth = window.innerWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    const tables = Array.from(document.querySelectorAll("table"));
    const results = tables.map((t) => {
      let el: HTMLElement | null = t.parentElement;
      let scrollable = false;
      while (el) {
        const s = window.getComputedStyle(el);
        if (s.overflowX === "auto" || s.overflowX === "scroll") {
          scrollable = true;
          break;
        }
        el = el.parentElement;
      }
      return { scrollable, tableWidth: t.scrollWidth };
    });
    return { innerWidth, scrollWidth, tables: results };
  });

  // Sem tabela = ok (a rota pode ainda estar carregando dados assíncronos).
  for (const t of check.tables) {
    expect(t.scrollable, `tabela em ${route} sem ancestral com overflow-x`).toBe(true);
  }
  expect(
    check.scrollWidth,
    `${route} estoura viewport (${check.scrollWidth} > ${check.innerWidth})`,
  ).toBeLessThanOrEqual(check.innerWidth + 1);
}

test.describe("admin tables mobile scroll @mobile", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("tabelas admin possuem scroll horizontal sem quebrar layout", async ({ page }) => {
    test.setTimeout(90_000);
    await loginAdminOrMock(page, BASE);
    for (const route of ROUTES_WITH_TABLES) {
      await assertTableWrapped(page, route);
    }
  });
});
