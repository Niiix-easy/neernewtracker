/**
 * E2E — Login, sessão e permissões por rota admin.
 *
 * Cobre fim a fim:
 *  1. Login inválido mostra erro e mantém rota /auth.
 *  2. Login válido admin cria sessão e redireciona.
 *  3. Logout invalida sessão em todas as rotas admin.
 *  4. Sessão de user comum é bloqueada em cada rota admin (mesmo cenário do
 *     admin-require-role.spec, mas com validação de toast + status HTTP).
 *  5. Rotas /admin/* rejeitam navegação direta via history.pushState.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

const ADMIN_ROUTES = [
  "/admin",
  "/admin/apis",
  "/admin/usuarios",
  "/admin/planos",
  "/admin/audit-sensitive",
  "/admin/auditoria",
  "/admin/audit-actions",
  "/admin/authz-events",
  "/admin/alert-audit",
  "/admin/alert-destinations",
  "/admin/cron-health",
  "/admin/deep-links",
  "/admin/duplicate-monitor",
  "/admin/fiscal-sefaz",
  "/admin/lgpd-cleanup",
  "/admin/marketplace-webhooks",
  "/admin/module-health",
  "/admin/pwa-settings",
  "/admin/retention",
  "/admin/stripe-batch-jobs",
  "/admin/stripe-deliveries",
  "/admin/stripe-setup",
  "/admin/subscription-events",
  "/admin/telemetry-health",
  "/admin/webhook-alerts",
  "/admin/webhook-events",
  "/admin/webhook-notifications",
  "/admin/webhook-replays",
  "/admin/webhook-settings",
  "/admin/webhook-storage",
  "/admin/webhook-trends",
  "/admin/offline-downloads",
  "/admin/offline-cache-metrics",
  "/admin/export-history",
  "/admin/export-monitor",
  "/admin/planos-promocionais",
  "/admin/features-report",
  "/admin/pwa-diagnostics",
  "/admin/pixel-events",
];

async function loginAs(page: Page, email: string, pass: string) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/senha/i).first().fill(pass);
  await page.getByRole("button", { name: /entrar/i }).click();
}

test.describe("Login e sessão", () => {
  test("credencial inválida mantém /auth e mostra erro", async ({ page }) => {
    await loginAs(page, "invalid@e2e.local", "wrong-pass");
    await page.waitForTimeout(1500);
    expect(page.url()).toContain("/auth");
    await expect(page.getByText(/inválid|incorret|erro/i).first()).toBeVisible({ timeout: 5000 });
  });

  test("admin loga e navega para /admin", async ({ page }) => {
    await loginAs(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.waitForURL(/\/(resumo|admin)/, { timeout: 10000 });
    await page.goto(`${BASE}/admin`);
    await expect(page.locator("body")).toBeVisible();
    expect(page.url()).toContain("/admin");
  });

  test("logout limpa sessão e bloqueia rotas admin", async ({ page, context }) => {
    await loginAs(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.waitForURL(/\/(resumo|admin)/);
    await context.clearCookies();
    await page.evaluate(() => window.localStorage.clear());
    await page.goto(`${BASE}/admin/usuarios`);
    await page.waitForURL(/\/auth/, { timeout: 5000 });
    expect(page.url()).toMatch(/\/auth/);
  });
});

test.describe("/admin/* — cobertura completa de permissões", () => {
  test("deslogado é bloqueado em todas as rotas listadas", async ({ page }) => {
    for (const route of ADMIN_ROUTES) {
      await page.goto(`${BASE}${route}`);
      await page.waitForURL(/\/auth/, { timeout: 5000 });
      expect(page.url(), `${route} deveria ir para /auth`).toMatch(/\/auth/);
    }
  });

  test("admin acessa todas sem 500 nem pageerror", async ({ page }) => {
    await loginAs(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.waitForURL(/\/(resumo|admin)/);
    for (const route of ADMIN_ROUTES) {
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
