/**
 * E2E: onboarding — aria-selected dos chips + foco visível preservado
 * durante a navegação por teclado.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.onboarding.v1";

test("chips anunciam aria-selected e foco permanece visível", async ({ page }) => {
  await loginAdminOrMock(page, "");
  await page.addInitScript((k) => window.localStorage.removeItem(k), KEY);
  await page.goto("/onboarding");
  await page.getByTestId("onboarding-wizard").waitFor();

  const chipIds = ["welcome", "connect", "sales", "notifications", "plans", "ready"];

  // Foca o inicial e valida aria-selected em todos.
  await page.getByTestId(`onboarding-check-${chipIds[0]}`).focus();
  for (const id of chipIds) {
    const el = page.getByTestId(`onboarding-check-${id}`);
    await expect(el).toHaveAttribute(
      "aria-selected",
      id === chipIds[0] ? "true" : "false",
    );
  }

  // Percorre com ArrowRight e valida aria-selected + foco visível a cada passo.
  for (let i = 0; i < chipIds.length; i++) {
    const cur = page.getByTestId(`onboarding-check-${chipIds[i]}`);
    await expect(cur).toBeFocused();

    // Ativa o passo (Enter → onClick → goTo).
    await page.keyboard.press("Enter");
    await expect(cur).toHaveAttribute("aria-selected", "true");
    // Os demais devem estar false.
    for (const other of chipIds.filter((x) => x !== chipIds[i])) {
      await expect(page.getByTestId(`onboarding-check-${other}`)).toHaveAttribute(
        "aria-selected", "false",
      );
    }

    // Foco visível: outline OU box-shadow não-nulos no elemento focado.
    const focusStyle = await cur.evaluate((el) => {
      const s = window.getComputedStyle(el);
      return {
        outlineStyle: s.outlineStyle,
        outlineWidth: s.outlineWidth,
        boxShadow: s.boxShadow,
      };
    });
    const hasVisibleFocus =
      (focusStyle.outlineStyle !== "none" && focusStyle.outlineWidth !== "0px") ||
      (focusStyle.boxShadow && focusStyle.boxShadow !== "none");
    expect(hasVisibleFocus).toBeTruthy();

    if (i < chipIds.length - 1) await page.keyboard.press("ArrowRight");
  }
});
