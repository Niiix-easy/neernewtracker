import { test, expect, devices } from "@playwright/test";

/**
 * iOS Safari não expõe `beforeinstallprompt`. O fluxo de instalação é manual:
 * usuário toca Compartilhar → Adicionar à Tela de Início. O app apenas
 * exibe um card com instruções.
 *
 * Este teste valida:
 * 1. iPhone Safari → card iOS visível, sem botão "Instalar app" nativo.
 * 2. iPhone in-app browser (Instagram/Facebook) → aviso de fallback.
 */
test.use({ ...devices["iPhone 13"] });

const IOS_INAPP_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0.0";

test("iOS Safari mostra instruções de Adicionar à Tela de Início", async ({ page }) => {
  await page.goto("/");
  // Se o app expõe o helper de instalação, ele deve renderizar as instruções iOS.
  const iosCard = page.getByText(/Adicionar à Tela de Início|Add to Home Screen/i);
  await expect(iosCard.first()).toBeVisible({ timeout: 5000 });
  // Não deve haver botão nativo "Instalar" (beforeinstallprompt não dispara no iOS).
  await expect(page.getByRole("button", { name: /^Instalar app$/i })).toHaveCount(0);
});

test("in-app browser (Instagram) exibe fallback de abrir no Safari", async ({ browser }) => {
  const context = await browser.newContext({
    ...devices["iPhone 13"],
    userAgent: IOS_INAPP_UA,
  });
  const page = await context.newPage();
  await page.goto("/");
  const fallback = page.getByText(/Abr(a|ir) no Safari|navegador in-app|Instagram/i);
  await expect(fallback.first()).toBeVisible({ timeout: 5000 });
  await context.close();
});
