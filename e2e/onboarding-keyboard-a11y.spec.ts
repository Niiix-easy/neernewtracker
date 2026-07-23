/**
 * E2E: onboarding — a11y por teclado.
 * - Setas navegam os chips da checklist (roving tabindex + role=tab).
 * - Enter/Space ativam o chip atual.
 * - "Pular tutorial" tem aria-label descritivo e é acessível via Tab + Enter.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.onboarding.v1";

test.describe("onboarding a11y — teclado", () => {
  test("setas navegam checklist e Enter ativa o passo", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.addInitScript((k) => window.localStorage.removeItem(k), KEY);
    await page.goto("/onboarding");
    await page.getByTestId("onboarding-wizard").waitFor();

    // Foca o chip atual (welcome).
    const welcome = page.getByTestId("onboarding-check-welcome");
    await welcome.focus();
    await expect(welcome).toBeFocused();
    await expect(welcome).toHaveAttribute("role", "tab");
    await expect(welcome).toHaveAttribute("aria-selected", "true");

    // ArrowRight → connect.
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("onboarding-check-connect")).toBeFocused();
    // ArrowRight → sales.
    await page.keyboard.press("ArrowRight");
    const sales = page.getByTestId("onboarding-check-sales");
    await expect(sales).toBeFocused();

    // Enter ativa (goTo) → aria-selected=true e Card mostra o passo.
    await page.keyboard.press("Enter");
    await expect(sales).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("onboarding-step")).toHaveAttribute("data-step", "sales");

    // End → último chip; Home → primeiro.
    await page.keyboard.press("End");
    await expect(page.getByTestId("onboarding-check-ready")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(page.getByTestId("onboarding-check-welcome")).toBeFocused();

    // ArrowLeft com wrap-around.
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("onboarding-check-ready")).toBeFocused();
  });

  test("botão Pular tutorial acessível por teclado + aria-label", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.addInitScript((k) => window.localStorage.removeItem(k), KEY);
    await page.goto("/onboarding");
    await page.getByTestId("onboarding-wizard").waitFor();

    const skip = page.getByTestId("onboarding-skip");
    await expect(skip).toHaveAttribute(
      "aria-label",
      "Pular tutorial e ir para o Resumo",
    );

    await skip.focus();
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/resumo/);

    const parsed = await page.evaluate(
      (k) => JSON.parse(window.localStorage.getItem(k) ?? "{}"),
      KEY,
    );
    expect(parsed.skipped).toBe(true);
  });
});
