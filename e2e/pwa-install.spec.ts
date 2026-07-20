import { test, expect } from "@playwright/test";

/**
 * Verifica que o botão de instalar PWA aparece na landing quando o
 * `beforeinstallprompt` é disparado, e que ao clicar o fluxo de instalação
 * é iniciado (o prompt nativo é chamado). Como Playwright/Chromium headless
 * não dispara `beforeinstallprompt` real, disparamos manualmente um evento
 * customizado com a mesma forma (prompt + userChoice).
 */
test.describe("PWA install button", () => {
  test("aparece na landing e chama prompt nativo", async ({ page }) => {
    // Grava chamadas a prompt() para assertar depois.
    await page.addInitScript(() => {
      (window as unknown as { __pwaPromptCalls: number }).__pwaPromptCalls = 0;
    });

    await page.goto("/");
    // Sem beforeinstallprompt, o botão não deve estar visível (fora de iOS).
    await expect(page.getByTestId("pwa-install-button")).toHaveCount(0);

    // Dispara evento sintético equivalente ao beforeinstallprompt.
    await page.evaluate(() => {
      const w = window as unknown as { __pwaPromptCalls: number };
      const evt = new Event("beforeinstallprompt") as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
      };
      evt.prompt = async () => { w.__pwaPromptCalls += 1; };
      evt.userChoice = Promise.resolve({ outcome: "accepted" as const });
      window.dispatchEvent(evt);
    });

    const btn = page.getByTestId("pwa-install-button");
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute("data-pwa-mode", "native");

    await btn.click();

    // O prompt nativo deve ter sido chamado.
    await expect
      .poll(async () =>
        page.evaluate(() => (window as unknown as { __pwaPromptCalls: number }).__pwaPromptCalls),
      )
      .toBeGreaterThan(0);
  });

  test("fallback CTA persiste após reload quando prompt já passou", async ({ page }) => {
    await page.goto("/");
    // Marca o flag manualmente (simulando prompt já disparado antes).
    await page.evaluate(() => window.localStorage.setItem("pwa-prompt-seen", "1"));
    await page.reload();

    const btn = page.getByTestId("pwa-install-button");
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute("data-pwa-mode", "fallback");
  });
});
