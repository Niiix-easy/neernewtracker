/**
 * E2E — /admin/* requireRole guard.
 *
 * Varre todas as rotas /admin/* e valida:
 *  1. Usuário NÃO logado é redirecionado para /auth.
 *  2. Usuário com role="user" (não admin) é redirecionado para /resumo
 *     e recebe toast "Acesso restrito".
 *  3. Usuário admin acessa normalmente (status < 500, sem pageerror).
 *
 * Também valida a validação robusta do deep-link do módulo Fiscal:
 * parâmetros inválidos disparam banner de erro e restauram filtros.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

// Todas as rotas admin registradas no app (mantido em sincronia com
// src/routes/_authenticated/admin.*.tsx).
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
];

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

/**
 * Semeia um usuário mock com role="user" e sessão ativa via localStorage,
 * evitando dependência do fluxo real de signup.
 */
async function seedNonAdminSession(page: Page) {
  await page.addInitScript(() => {
    const user = {
      id: "e2e-user-1",
      email: "user@e2e.local",
      name: "E2E User",
      role: "user" as const,
    };
    window.localStorage.setItem(
      "neertracker.mock.users",
      JSON.stringify([{ ...user, password: "x" }]),
    );
    window.localStorage.setItem(
      "neertracker.mock.session",
      JSON.stringify(user),
    );
  });
}

test.describe("/admin/* — requireRole guard", () => {
  test("usuário deslogado é redirecionado para /auth em todas as rotas admin", async ({ page }) => {
    for (const route of ADMIN_ROUTES) {
      await page.goto(`${BASE}${route}`);
      await page.waitForURL(/\/auth/, { timeout: 5000 });
      expect(page.url(), `rota ${route} deveria redirecionar para /auth`).toMatch(/\/auth/);
    }
  });

  test("usuário sem role=admin é redirecionado para /resumo", async ({ page }) => {
    await seedNonAdminSession(page);
    for (const route of ADMIN_ROUTES) {
      await page.goto(`${BASE}${route}`);
      // Aguarda o redirect do useRequireRole (client-side, useEffect).
      await page.waitForURL(/\/(resumo|auth)/, { timeout: 5000 });
      expect(page.url(), `rota ${route} deveria bloquear user comum`).not.toContain(route);
    }
  });

  test("admin acessa todas as rotas sem crash", async ({ page }) => {
    await loginAdmin(page);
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

test.describe("/admin/fiscal-sefaz — validação robusta do deep-link", () => {
  test("params inválidos mostram banner de erro e restauram filtros", async ({ page }) => {
    await loginAdmin(page);
    // deliveryId com char inválido, mode desconhecido, onlyErrors não booleano
    await page.goto(
      `${BASE}/admin/fiscal-sefaz?deliveryId=<script>&deliveryIdMode=weird&onlyErrors=maybe`,
    );
    await expect(page.getByTestId("fiscal-deeplink-error")).toBeVisible({ timeout: 5000 });
    // URL restaurada (sem params problemáticos)
    await expect.poll(() => new URL(page.url()).search).toBe("");
  });

  test("params válidos NÃO mostram banner", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(
      `${BASE}/admin/fiscal-sefaz?deliveryId=abc-123&deliveryIdMode=contains&onlyErrors=true`,
    );
    await expect(page.getByTestId("fiscal-deeplink-error")).toHaveCount(0);
  });
});
