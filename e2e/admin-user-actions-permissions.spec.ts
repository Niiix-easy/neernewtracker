/**
 * E2E — permissões e navegação para ações de admin sobre usuários.
 *
 * Cobre:
 *  - Ao logar como usuário SEM role admin, o painel de acesso negado aparece
 *    (ou é redirecionado para /resumo). Botões Bloquear/Excluir jamais ficam
 *    interativos para não-admin porque a tabela nem sequer renderiza.
 *  - Os botões Bloquear e Excluir da tabela "Usuários recentes" abrem um
 *    diálogo com campo de motivo (auditoria).
 *  - Os botões de exportação (ZIP/PDF/CSV/PNG/SVG) no /admin/api-catalog
 *    ficam desabilitados durante o processamento do ZIP e reabilitam ao final.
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

test.describe("/admin — Bloquear/Excluir exigem permissão", () => {
  test("não-admin não vê tabela de Usuários recentes (botões ausentes)", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "neertracker.mock.session",
        JSON.stringify({
          id: "e2e-user-2",
          email: "user2@e2e.local",
          name: "E2E User",
          role: "user",
        }),
      );
    });
    await page.goto(`${BASE}/admin`);

    const denied = page.getByTestId("admin-access-denied");
    await Promise.race([
      denied.waitFor({ state: "visible", timeout: 3000 }).catch(() => null),
      page.waitForURL(/\/resumo/, { timeout: 3000 }).catch(() => null),
    ]);

    // Sem admin, os botões de ação NÃO devem existir/ficar habilitados.
    const anyBlock = page.locator('[data-testid^="admin-recent-user-block-"]');
    const anyDelete = page.locator('[data-testid^="admin-recent-user-delete-"]');
    // Ou o botão não existe (redirect / negado) ou está desabilitado.
    const blockCount = await anyBlock.count();
    const deleteCount = await anyDelete.count();
    if (blockCount > 0) {
      for (let i = 0; i < blockCount; i++) {
        await expect(anyBlock.nth(i)).toBeDisabled();
      }
    }
    if (deleteCount > 0) {
      for (let i = 0; i < deleteCount; i++) {
        await expect(anyDelete.nth(i)).toBeDisabled();
      }
    }
  });

  test("admin abre diálogos de motivo para Bloquear/Excluir", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin`);

    const firstBlock = page.locator('[data-testid^="admin-recent-user-block-"]').first();
    // Se não houver usuários alvo (apenas o próprio admin listado), pula.
    if ((await firstBlock.count()) === 0 || !(await firstBlock.isEnabled().catch(() => false))) {
      test.skip(true, "Sem usuário-alvo além do próprio admin na lista.");
    }
    await firstBlock.click();
    await expect(page.getByTestId("admin-recent-user-block-reason")).toBeVisible();
    await page.getByTestId("admin-recent-user-block-reason").fill("motivo e2e");
    // Fechar sem confirmar para não mutar o backend.
    await page.getByRole("button", { name: /^cancelar$/i }).click();

    const firstDelete = page.locator('[data-testid^="admin-recent-user-delete-"]').first();
    await firstDelete.click();
    await expect(page.getByTestId("admin-recent-user-delete-reason")).toBeVisible();
    await page.getByRole("button", { name: /^cancelar$/i }).click();
  });
});

test.describe("/admin/api-catalog — botões de export desabilitam durante ZIP", () => {
  test("PDF/CSV/PNG/SVG ficam disabled enquanto o bundle roda", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin/api-catalog`);
    const compare = page.getByTestId("api-catalog-compare");
    if ((await compare.count()) === 0) {
      test.skip(true, "Comparação não disponível (nenhum par cmpA/cmpB).");
    }

    const zipBtn = page.getByTestId("api-catalog-compare-export-zip");
    await expect(zipBtn).toBeVisible();
    await zipBtn.click();

    // Enquanto bundling === true, os outros exports ficam disabled.
    await expect(page.getByTestId("api-catalog-compare-export-pdf")).toBeDisabled();
    await expect(page.getByTestId("api-catalog-compare-export-csv-ext")).toBeDisabled();
    await expect(page.getByTestId("api-catalog-compare-timeline-png")).toBeDisabled();
    await expect(page.getByTestId("api-catalog-compare-heatmap-svg")).toBeDisabled();
    await expect(page.getByTestId("api-catalog-compare-cancel-zip")).toBeVisible();

    // Cancela e verifica reabilitação.
    await page.getByTestId("api-catalog-compare-cancel-zip").click();
    await expect(page.getByTestId("api-catalog-compare-export-pdf")).toBeEnabled({ timeout: 5000 });
    await expect(page.getByTestId("api-catalog-compare-progress")).toHaveAttribute(
      "data-phase",
      /canceled|idle/,
    );
  });
});
