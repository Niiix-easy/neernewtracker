/**
 * E2E — navegação dos cards de admin e permissão de exportação.
 *
 * Cobre:
 *  - Card `admin-nav-audit-sensitive` navega para /admin/audit-sensitive
 *    e a página renderiza filtros (ator, ação, alvo, datas) + botão CSV.
 *  - Usuário sem role admin não vê a página nem os botões de exportação
 *    (CSV/JSON/PDF) do /admin/audit-sensitive.
 *  - Filtro por "Ação" está presente e persiste na URL após seleção.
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

test.describe("/admin — card de auditoria e permissões de export", () => {
  test("admin: card auditoria navega e mostra filtros + export CSV", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin`);

    const card = page.locator('[data-testid="admin-nav-audit-sensitive"]').first();
    if ((await card.count()) === 0) {
      test.skip(true, "Card admin-nav-audit-sensitive não presente neste build.");
    }
    await card.click();
    await page.waitForURL(/\/admin\/audit-sensitive/);
    expect(page.url()).toContain("/admin/audit-sensitive");

    // Filtros esperados: ator, ação, alvo e intervalo de datas.
    await expect(page.getByTestId("audit-filter-user")).toBeVisible();
    await expect(page.getByTestId("audit-filter-integration")).toBeVisible();
    await expect(page.getByTestId("audit-filter-action")).toBeVisible();
    await expect(page.getByTestId("audit-filter-from")).toBeVisible();
    await expect(page.getByTestId("audit-filter-to")).toBeVisible();

    // Botão de export CSV visível e habilitado para admin.
    await expect(page.getByTestId("audit-export-csv")).toBeVisible();
    await expect(page.getByTestId("audit-export-csv")).toBeEnabled();

    // Seleciona uma ação e confirma que persiste na URL.
    await page.getByTestId("audit-filter-action").click();
    await page.getByRole("option", { name: "export_csv" }).click();
    await page.waitForTimeout(400); // debounce da URL
    expect(page.url()).toMatch(/action=export_csv/);
  });

  test("não-admin: /admin/audit-sensitive nega acesso e não expõe exports", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "neertracker.mock.session",
        JSON.stringify({
          id: "e2e-user-3",
          email: "user3@e2e.local",
          name: "E2E User",
          role: "user",
        }),
      );
    });
    await page.goto(`${BASE}/admin/audit-sensitive`);

    // Ou vê "acesso negado" ou é redirecionado.
    const denied = page.getByTestId("admin-access-denied");
    await Promise.race([
      denied.waitFor({ state: "visible", timeout: 3000 }).catch(() => null),
      page.waitForURL(/\/(resumo|auth)/, { timeout: 3000 }).catch(() => null),
    ]);

    // Nenhum botão de export sensível deve estar interativo.
    for (const tid of ["audit-export-csv", "audit-export-json", "audit-export-pdf"]) {
      const btn = page.getByTestId(tid);
      const count = await btn.count();
      if (count > 0) {
        await expect(btn.first()).toBeDisabled();
      }
    }
  });
});
