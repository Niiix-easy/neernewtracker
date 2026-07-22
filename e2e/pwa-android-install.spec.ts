/**
 * E2E — fluxo de instalação PWA no Android/Chrome.
 *
 * Playwright/Chromium headless não dispara `beforeinstallprompt` real, então
 * simulamos: (1) botão aparece após o evento, (2) `.prompt()` é chamado ao
 * clicar, (3) `userChoice: accepted` seguido de `appinstalled` remove o CTA
 * e limpa a flag do localStorage.
 */
import { test, expect, devices } from "@playwright/test";

test.use({
  ...devices["Pixel 5"],
  userAgent:
    "Mozilla/5.0 (Linux; Android 13; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) " +
    "Chrome/122.0.0.0 Mobile Safari/537.36",
});

test.describe("PWA install — Android/Chrome", () => {
  test("prompt nativo → aceito → CTA some após appinstalled", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __pwaPromptCalls: number }).__pwaPromptCalls = 0;
    });
    await page.goto("/");

    // Sem beforeinstallprompt inicial e sem UA iOS → botão não visível.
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

    await expect
      .poll(async () =>
        page.evaluate(() => (window as unknown as { __pwaPromptCalls: number }).__pwaPromptCalls),
      )
      .toBeGreaterThan(0);

    // Simula conclusão da instalação.
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(page.getByTestId("pwa-install-button")).toHaveCount(0);
    const flag = await page.evaluate(() => window.localStorage.getItem("pwa-prompt-seen"));
    expect(flag).toBeNull();
  });
});
