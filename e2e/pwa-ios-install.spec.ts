/**
 * E2E — simulação iOS/Safari:
 * - beforeinstallprompt NÃO é disparado (comportamento real do iOS).
 * - O CTA aparece via detecção de UA e abre o card de instruções
 *   "Adicionar à Tela de Início".
 * - O CTA persiste ao navegar entre páginas (localStorage `pwa-prompt-seen`).
 * - Ao simular `appinstalled` o CTA some e a flag em localStorage é limpa.
 */
import { test, expect, devices } from "@playwright/test";

const iPhone = devices["iPhone 13"];

test.use({
  ...iPhone,
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) " +
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
});

test.describe("PWA install — iOS/Safari fallback", () => {
  test("mostra instruções de Adicionar à Tela de Início, persiste e limpa ao instalar", async ({ page }) => {
    await page.goto("/");

    // iOS: o botão deve aparecer sem beforeinstallprompt, em modo 'ios'.
    const btn = page.getByTestId("pwa-install-button");
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute("data-pwa-mode", "ios");

    // Nome dinâmico do app no rótulo do botão
    await expect(btn).toContainText(/Instalar\s+\S+/i);

    // Clicar abre/rola até o card de instruções específico do iOS
    await btn.click();
    const instructions = page.getByTestId("pwa-ios-instructions");
    await expect(instructions).toBeVisible();
    await expect(instructions).toContainText(/Compartilhar/i);
    await expect(instructions).toContainText(/Adicionar à Tela de Início/i);

    // Persistência: flag salva em localStorage
    const flag = await page.evaluate(() => window.localStorage.getItem("pwa-prompt-seen"));
    expect(flag).toBe("1");

    // Navega para outra rota — o CTA continua disponível ao voltar
    await page.goto("/auth");
    const flagAfterNav = await page.evaluate(() => window.localStorage.getItem("pwa-prompt-seen"));
    expect(flagAfterNav).toBe("1");

    await page.goto("/");
    await expect(page.getByTestId("pwa-install-button")).toBeVisible();
    await expect(page.getByTestId("pwa-install-button")).toHaveAttribute("data-pwa-mode", "ios");

    // Simula instalação concluída → CTA some e flag é limpa
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(page.getByTestId("pwa-install-button")).toHaveCount(0);
    const flagAfterInstall = await page.evaluate(() =>
      window.localStorage.getItem("pwa-prompt-seen"),
    );
    expect(flagAfterInstall).toBeNull();
  });
});
