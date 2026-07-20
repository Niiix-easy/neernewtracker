/**
 * E2E smoke — valida que rotas principais respondem sem erro fatal.
 * Cobre rotas públicas e (quando autenticado) as principais autenticadas.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

const PUBLIC_ROUTES = ["/", "/auth", "/lgpd"];
const AUTH_ROUTES = [
  "/resumo",
  "/vendas",
  "/despesas",
  "/campanhas",
  "/eventos",
  "/taxas",
  "/notificacoes",
  "/assinatura",
  "/privacidade",
  "/configuracoes",
  "/integracoes",
  "/webhooks",
  "/admin",
  "/admin/apis",
  "/admin/usuarios",
  "/admin/planos",
  "/admin/audit-sensitive",
  "/admin/auditoria",
  "/admin/cron-health",
];

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

test.describe("Smoke — rotas principais respondem", () => {
  for (const route of PUBLIC_ROUTES) {
    test(`pública ${route}`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (err) => errors.push(err.message));
      const resp = await page.goto(`${BASE}${route}`);
      expect(resp?.status(), `status ${route}`).toBeLessThan(500);
      await expect(page.locator("body")).toBeVisible();
      expect(errors, `pageerrors em ${route}`).toEqual([]);
    });
  }

  test("rotas autenticadas carregam sem crash", async ({ page }) => {
    await loginAdmin(page);
    for (const route of AUTH_ROUTES) {
      const errors: string[] = [];
      const onErr = (err: Error) => errors.push(`${route}: ${err.message}`);
      page.on("pageerror", onErr);
      const resp = await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
      expect(resp?.status(), `status ${route}`).toBeLessThan(500);
      await expect(page.locator("body")).toBeVisible();
      page.off("pageerror", onErr);
      expect(errors, `pageerrors em ${route}`).toEqual([]);
    }
  });
});
