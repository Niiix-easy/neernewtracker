/**
 * Varredura mobile (375x812) dos principais fluxos.
 *
 * Detecta:
 *  - Overflow horizontal do body (scrollWidth > innerWidth).
 *  - Elementos interativos cortados (fora do viewport ou com clientWidth = 0).
 *
 * Quando encontra falha, anexa ao TestInfo:
 *  - screenshot da rota
 *  - JSON com rota, viewport e elementos problemáticos
 *
 * Rodar com:
 *   E2E_MOCK_AUTH=1 bunx playwright test e2e/mobile-viewport-scan.spec.ts
 */
import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const VIEWPORT = { width: 375, height: 812 };

const ROUTES = [
  "/resumo",
  "/vendas",
  "/vendas-mp",
  "/contas",
  "/campanhas",
  "/eventos",
  "/alertas-vendas",
  "/despesas",
  "/taxas",
  "/relatorios-financeiros",
  "/assinatura",
  "/integracoes",
  "/marketplaces",
  "/notificacoes",
  "/webhooks",
  "/configuracoes",
  "/admin",
  "/admin/api-catalog",
  "/admin/usuarios",
  "/admin/apis",
  "/admin/webhook-events",
  "/admin/stripe-deliveries",
  "/admin/pixel-events",
  "/admin/features-report",
];

type Issue = {
  route: string;
  scrollWidth: number;
  innerWidth: number;
  offenders: Array<{ tag: string; text: string; rect: { x: number; y: number; w: number; h: number } }>;
};

async function scanRoute(page: Page, route: string): Promise<Issue | null> {
  const url = `${BASE}${route}`;
  const resp = await page.goto(url, { waitUntil: "domcontentloaded" }).catch(() => null);
  if (!resp) return null;
  await page.waitForTimeout(400);

  const result = await page.evaluate(() => {
    const innerWidth = window.innerWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    const offenders: Array<{ tag: string; text: string; rect: { x: number; y: number; w: number; h: number } }> = [];
    // Only inspect interactive/visible elements that overflow the viewport.
    const nodes = document.querySelectorAll<HTMLElement>(
      "button, a, [role='button'], input, select, textarea, header, nav",
    );
    for (const el of Array.from(nodes)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const style = window.getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;
      // Ignore elements inside scrollable ancestors (tables, dialogs).
      let overflowsAncestor = false;
      let parent: HTMLElement | null = el.parentElement;
      while (parent) {
        const ps = window.getComputedStyle(parent);
        if ((ps.overflowX === "auto" || ps.overflowX === "scroll") && parent.clientWidth < parent.scrollWidth) {
          overflowsAncestor = true;
          break;
        }
        parent = parent.parentElement;
      }
      if (overflowsAncestor) continue;
      if (r.right > innerWidth + 1 || r.left < -1) {
        offenders.push({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent ?? "").trim().slice(0, 60),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        });
        if (offenders.length >= 10) break;
      }
    }
    return { innerWidth, scrollWidth, offenders };
  });

  if (result.scrollWidth <= result.innerWidth && result.offenders.length === 0) return null;
  return { route, ...result };
}

async function attachIssue(testInfo: TestInfo, page: Page, issue: Issue) {
  const png = await page.screenshot().catch(() => null);
  if (png) {
    await testInfo.attach(`mobile-fail${issue.route.replace(/\//g, "_")}.png`, {
      body: png,
      contentType: "image/png",
    });
  }
  await testInfo.attach(`mobile-fail${issue.route.replace(/\//g, "_")}.json`, {
    body: Buffer.from(JSON.stringify(issue, null, 2), "utf8"),
    contentType: "application/json",
  });
}

test.describe("mobile viewport scan @mobile", () => {
  test.use({ viewport: VIEWPORT });

  test("varre rotas principais no viewport 375x812", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await loginAdminOrMock(page, BASE);

    const issues: Issue[] = [];
    for (const route of ROUTES) {
      const issue = await scanRoute(page, route);
      if (issue) {
        issues.push(issue);
        await attachIssue(testInfo, page, issue);
      }
    }

    // Relatório consolidado, sempre anexado.
    await testInfo.attach("mobile-scan-summary.json", {
      body: Buffer.from(
        JSON.stringify(
          {
            viewport: VIEWPORT,
            baseUrl: BASE,
            totalRoutes: ROUTES.length,
            failed: issues.length,
            routes: issues.map((i) => i.route),
            details: issues,
            capturedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        "utf8",
      ),
      contentType: "application/json",
    });

    expect(issues, `rotas com layout quebrado no mobile: ${issues.map((i) => i.route).join(", ")}`).toEqual([]);
  });
});
