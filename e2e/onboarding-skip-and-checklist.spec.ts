/**
 * E2E: onboarding — botão "Pular tutorial" persiste em localStorage e o
 * usuário continua com acesso à sidebar/módulos; checklist visual marca
 * passos concluídos e o progresso persiste após reload.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.onboarding.v1";

test.describe("onboarding checklist + skip", () => {
  test("pular tutorial marca localStorage e mantém sidebar acessível", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/onboarding");
    await page.getByTestId("onboarding-wizard").waitFor();

    await page.getByTestId("onboarding-skip").click();
    await page.waitForURL(/\/resumo/);

    const stored = await page.evaluate((k) => window.localStorage.getItem(k), KEY);
    expect(stored).toBeTruthy();
    const parsed = JSON.parse(stored!);
    expect(parsed.skipped).toBe(true);
    expect(parsed.skippedAt).toBeTruthy();
    expect(parsed.completed).toBe(true);

    // Sidebar segue navegável — módulos essenciais aparecem.
    await expect(page.getByRole("link", { name: /Tutorial/i })).toBeVisible();
    // Volta para /onboarding e vê badge de "Pulado".
    await page.goto("/onboarding");
    await expect(page.getByTestId("onboarding-skipped-badge")).toBeVisible();
  });

  test("checklist marca passos e persiste após reload", async ({ page }) => {
    await loginAdminOrMock(page, "");
    // Zera estado.
    await page.addInitScript((k) => window.localStorage.removeItem(k), KEY);
    await page.goto("/onboarding");
    await page.getByTestId("onboarding-wizard").waitFor();

    // Avança 3 passos.
    await page.getByTestId("onboarding-next").click();
    await page.getByTestId("onboarding-next").click();
    await page.getByTestId("onboarding-next").click();

    // Checklist reflete 3 passos concluídos (welcome, connect, sales).
    for (const id of ["welcome", "connect", "sales"]) {
      await expect(page.getByTestId(`onboarding-check-${id}`)).toHaveAttribute("data-done", "true");
    }
    await expect(page.getByTestId("onboarding-progress")).toHaveAttribute("data-progress", /^(50|5\d|6\d)$/);
    await expect(page.getByTestId("onboarding-progress-label")).toContainText("3 de 6");

    // Reload — estado persiste.
    await page.reload();
    await page.getByTestId("onboarding-wizard").waitFor();
    for (const id of ["welcome", "connect", "sales"]) {
      await expect(page.getByTestId(`onboarding-check-${id}`)).toHaveAttribute("data-done", "true");
    }
    await expect(page.getByTestId("onboarding-progress-label")).toContainText("3 de 6");

    const parsed = await page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) ?? "{}"), KEY);
    expect(parsed.stepsDone).toEqual(expect.arrayContaining(["welcome", "connect", "sales"]));
  });
});
