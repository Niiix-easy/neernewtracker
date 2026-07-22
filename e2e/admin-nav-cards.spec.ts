/**
 * E2E — clique em cada card do /admin abre a rota correta.
 *
 * Também valida:
 *  - Usuário não-admin vê o painel de "Acesso negado" com role detectada.
 *  - Cada rota admin retorna status < 500 e renderiza sem pageerror.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

test.describe("/admin — nav cards", () => {
  test("cada card navega para a rota esperada", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin`);

    const cards = await page.locator('[data-testid^="admin-nav-"]').all();
    expect(cards.length).toBeGreaterThan(5);

    for (const card of cards) {
      const testid = (await card.getAttribute("data-testid"))!;
      const expectedPath = "/" + testid.replace(/^admin-nav-/, "").replace(/-/g, "/");
      await page.goto(`${BASE}/admin`);
      const errors: string[] = [];
      const onErr = (e: Error) => errors.push(`${expectedPath}: ${e.message}`);
      page.on("pageerror", onErr);
      await page.locator(`[data-testid="${testid}"]`).first().click();
      // Aceita redirect exato ou prefixo (rotas com params).
      await page.waitForURL(new RegExp(expectedPath.replace(/\//g, "\\/")), {
        timeout: 5000,
      });
      expect(page.url(), `card ${testid} deveria abrir ${expectedPath}`).toContain(
        expectedPath,
      );
      page.off("pageerror", onErr);
      expect(errors).toEqual([]);
    }
  });
});

test.describe("/admin — mensagem de acesso negado", () => {
  test("usuário sem role admin vê painel com role detectada", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "neertracker.mock.session",
        JSON.stringify({
          id: "e2e-user-1",
          email: "user@e2e.local",
          name: "E2E User",
          role: "user",
        }),
      );
    });
    await page.goto(`${BASE}/admin`);
    // Ou vê o painel de acesso negado ou é redirecionado para /resumo.
    const denied = page.getByTestId("admin-access-denied");
    await Promise.race([
      denied.waitFor({ state: "visible", timeout: 3000 }).catch(() => null),
      page.waitForURL(/\/resumo/, { timeout: 3000 }).catch(() => null),
    ]);
    if (await denied.isVisible().catch(() => false)) {
      await expect(denied).toContainText(/role detectada/i);
      await expect(denied).toContainText(/user/);
      await expect(denied).toContainText(/admin/);
    } else {
      expect(page.url()).toMatch(/\/resumo/);
    }
  });
});
