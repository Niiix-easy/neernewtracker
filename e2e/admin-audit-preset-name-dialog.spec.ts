/**
 * E2E: dialog de nomear preset — persistência do nome e leitura correta
 * após recarregar a página.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const PRESETS_KEY = "neertracker.admin.sensitive.presets.v1";

test("nome do preset persiste em localStorage e reaparece após reload", async ({ page }) => {
  await loginAdminOrMock(page, "");
  await page.addInitScript((k) => window.localStorage.removeItem(k), PRESETS_KEY);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-filter-q").fill("cancel");
  await page.waitForTimeout(300);

  // Abre dialog e valida nome sugerido não vazio.
  await page.getByTestId("audit-preset-menu").click();
  await page.getByTestId("audit-preset-save").click();
  const dialog = page.getByTestId("audit-preset-save-dialog");
  await expect(dialog).toBeVisible();
  const input = page.getByTestId("audit-preset-save-name-input");
  const suggested = await input.inputValue();
  expect(suggested.length).toBeGreaterThan(0);

  // Preenche nome customizado.
  const customName = "Rate limit — Q4/2026";
  await input.fill(customName);
  await page.getByTestId("audit-preset-save-confirm").click();
  await expect(dialog).toBeHidden();

  // Persistência imediata.
  const stored = await page.evaluate(
    (k) => JSON.parse(window.localStorage.getItem(k) ?? "[]"),
    PRESETS_KEY,
  );
  expect(stored).toHaveLength(1);
  expect(stored[0].name).toBe(customName);
  expect(stored[0].search.q).toBe("cancel");

  // Validação de nome vazio bloqueia o salvamento.
  await page.getByTestId("audit-preset-menu").click();
  await page.getByTestId("audit-preset-save").click();
  await page.getByTestId("audit-preset-save-name-input").fill("");
  await expect(page.getByTestId("audit-preset-save-confirm")).toBeDisabled();
  await page.getByTestId("audit-preset-save-cancel").click();

  // Reload: nome permanece e é exibido no menu.
  await page.reload();
  await page.getByTestId("audit-filtered-count-value").waitFor();
  await page.getByTestId("audit-preset-menu").click();
  const item = page.locator('[data-testid^="audit-preset-item-"]').first();
  await expect(item).toHaveAttribute("data-name", customName);
  await expect(item).toContainText(customName);
});
