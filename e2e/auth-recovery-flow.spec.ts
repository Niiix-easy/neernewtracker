/**
 * E2E — fluxo de recovery de senha.
 *
 * Simula o link do e-mail (URL com `type=recovery`) e valida que:
 *  - O usuário é levado para /reset-password
 *  - NÃO é redirecionado para /resumo em nenhum momento
 *  - A tela mostra o formulário de nova senha
 */
import { test, expect } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";

test.describe("Recovery de senha", () => {
  test("link de recovery abre /reset-password e não vai para /resumo", async ({ page }) => {
    const seenUrls: string[] = [];
    page.on("framenavigated", (f) => {
      if (f === page.mainFrame()) seenUrls.push(f.url());
    });

    // Simula o link do e-mail: hash com type=recovery (padrão Supabase).
    await page.goto(`${BASE}/#access_token=fake&type=recovery&refresh_token=fake`);

    // Deve terminar em /reset-password
    await page.waitForURL(/\/reset-password/, { timeout: 5000 });
    expect(page.url()).toContain("/reset-password");

    // Nunca deve ter passado por /resumo
    const foiParaResumo = seenUrls.some((u) => new URL(u).pathname === "/resumo");
    expect(foiParaResumo, `URLs visitadas: ${seenUrls.join(", ")}`).toBe(false);

    // Formulário de nova senha deve estar visível
    await expect(
      page.getByRole("heading", { name: /redefinir|nova senha/i }).first(),
    ).toBeVisible({ timeout: 5000 });
  });

  test("query param type=recovery também abre /reset-password", async ({ page }) => {
    await page.goto(`${BASE}/?type=recovery`);
    await page.waitForURL(/\/reset-password/, { timeout: 5000 });
    expect(page.url()).toContain("/reset-password");
    expect(page.url()).not.toContain("/resumo");
  });
});
