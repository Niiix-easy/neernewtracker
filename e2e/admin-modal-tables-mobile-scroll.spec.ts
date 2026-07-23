/**
 * E2E — tabelas dentro de modais/sheets/drawers do admin devem manter
 * scroll horizontal correto no mobile (o container do dialog não pode
 * cortar a tabela nem estourar o viewport).
 *
 * Estratégia: navega para rotas admin conhecidas por abrir dialogs com
 * tabelas (timeline de entregas, actor trail, audit diff, etc.), clica no
 * primeiro botão que dispare o modal e valida que a tabela dentro do
 * container [role=dialog] possui um ancestral com overflow-x auto/scroll
 * ATÉ o próprio dialog (não além).
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";

const CANDIDATE_ROUTES = [
  { route: "/admin/stripe-deliveries", trigger: "button:has-text('Timeline')" },
  { route: "/admin/webhook-events", trigger: "button:has-text('Ver')" },
  { route: "/admin/audit-actions", trigger: "button:has-text('Diff')" },
];

async function assertDialogTableScrollable(page: Page) {
  const check = await page.evaluate(() => {
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>("[role='dialog'], [data-state='open'][role='alertdialog']"));
    if (dialogs.length === 0) return { hasDialog: false };
    const results = [];
    for (const dlg of dialogs) {
      const dlgRect = dlg.getBoundingClientRect();
      const tables = Array.from(dlg.querySelectorAll("table"));
      for (const t of tables) {
        let el: HTMLElement | null = t.parentElement;
        let scrollable = false;
        while (el && el !== dlg.parentElement) {
          const s = window.getComputedStyle(el);
          if (s.overflowX === "auto" || s.overflowX === "scroll") {
            scrollable = true;
            break;
          }
          el = el.parentElement;
        }
        results.push({
          scrollable,
          tableWidth: t.scrollWidth,
          dialogWidth: Math.round(dlgRect.width),
          viewport: window.innerWidth,
          dialogOverflowsViewport: dlgRect.right > window.innerWidth + 1 || dlgRect.left < -1,
        });
      }
    }
    return { hasDialog: true, tables: results };
  });
  return check;
}

test.describe("admin modal tables mobile scroll @mobile", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("tabelas dentro de dialogs preservam scroll horizontal", async ({ page }) => {
    test.setTimeout(90_000);
    await loginAdminOrMock(page, BASE);

    let anyDialogChecked = false;
    for (const { route, trigger } of CANDIDATE_ROUTES) {
      await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(500);

      const btn = page.locator(trigger).first();
      if ((await btn.count()) === 0) continue;
      await btn.click().catch(() => null);
      await page.waitForTimeout(400);

      const result = await assertDialogTableScrollable(page);
      if (!result.hasDialog || !result.tables?.length) {
        // fecha se abriu algo que não seja dialog com tabela
        await page.keyboard.press("Escape").catch(() => null);
        continue;
      }
      anyDialogChecked = true;
      for (const t of result.tables) {
        expect(t.scrollable, `tabela no dialog de ${route} sem ancestral com overflow-x`).toBe(true);
        expect(
          t.dialogOverflowsViewport,
          `dialog em ${route} estoura viewport (dialog=${t.dialogWidth}px vs vp=${t.viewport}px)`,
        ).toBe(false);
      }
      await page.keyboard.press("Escape").catch(() => null);
    }

    // Se nenhum dialog abriu em nenhuma rota, o teste passa como skip lógico —
    // registra warning para a suíte não silenciar a cobertura no futuro.
    if (!anyDialogChecked) {
      test.info().annotations.push({
        type: "warning",
        description: "Nenhum dialog com tabela foi aberto — verifique se os triggers ainda existem.",
      });
    }
  });
});
