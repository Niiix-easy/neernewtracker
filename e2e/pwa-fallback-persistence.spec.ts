/**
 * E2E — o CTA de fallback (localStorage `pwa-prompt-seen`) persiste
 * ao navegar entre páginas e só some após simular `appinstalled`.
 */
import { test, expect } from "@playwright/test";

test.describe("PWA fallback persistence", () => {
  test("CTA persiste navegando e some ao instalar", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => window.localStorage.setItem("pwa-prompt-seen", "1"));
    await page.reload();

    // aparece na landing
    await expect(page.getByTestId("pwa-install-button")).toBeVisible();

    // navega para /auth — o CTA continua aparecendo se houver header PWA.
    // (na /auth pode não haver, então validamos apenas persistência do flag.)
    await page.goto("/auth");
    const flag1 = await page.evaluate(() => window.localStorage.getItem("pwa-prompt-seen"));
    expect(flag1).toBe("1");

    // volta pra landing — CTA ainda deve estar visível
    await page.goto("/");
    const btn = page.getByTestId("pwa-install-button");
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute("data-pwa-mode", "fallback");

    // simula appinstalled → botão some e flag limpa
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(page.getByTestId("pwa-install-button")).toHaveCount(0);
    const flag2 = await page.evaluate(() => window.localStorage.getItem("pwa-prompt-seen"));
    expect(flag2).toBeNull();
  });
});
