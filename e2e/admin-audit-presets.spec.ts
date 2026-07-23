/**
 * E2E: presets em /admin/audit-sensitive — salvar, carregar, excluir.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const PRESETS_KEY = "neertracker.admin.sensitive.presets.v1";

test("salvar/carregar/excluir preset restaura filtros e URL", async ({ page }) => {
  await loginAdminOrMock(page, "");
  await page.addInitScript((k) => window.localStorage.removeItem(k), PRESETS_KEY);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  // Aplica filtros distintos.
  await page.getByTestId("audit-filter-q").fill("cancel");
  await page.getByTestId("audit-sort-action").click();
  await page.getByTestId("audit-csv-page-only").check();
  await page.waitForTimeout(400);

  // Salva preset via dialog.
  await page.getByTestId("audit-preset-menu").click();
  await page.getByTestId("audit-preset-save").click();
  await page.getByTestId("audit-preset-save-name-input").fill("meu-preset");
  await page.getByTestId("audit-preset-save-confirm").click();

  // Confirma persistência.
  const stored = await page.evaluate(
    (k) => JSON.parse(window.localStorage.getItem(k) ?? "[]"),
    PRESETS_KEY,
  );
  expect(stored).toHaveLength(1);
  expect(stored[0].name).toBe("meu-preset");
  expect(stored[0].search.q).toBe("cancel");
  expect(stored[0].search.scope).toBe("page");

  // Limpa filtros manualmente.
  await page.getByTestId("audit-filter-q").fill("");
  await page.getByTestId("audit-csv-page-only").uncheck();
  await page.waitForTimeout(400);

  // Carrega o preset.
  await page.getByTestId("audit-preset-menu").click();
  await page.locator('[data-testid^="audit-preset-item-"]').first().click();

  await expect(page.getByTestId("audit-filter-q")).toHaveValue("cancel");
  await expect(page.getByTestId("audit-csv-page-only")).toBeChecked();
  await page.waitForTimeout(400);
  expect(new URL(page.url()).searchParams.get("q")).toBe("cancel");
  expect(new URL(page.url()).searchParams.get("scope")).toBe("page");

  // Exclui o preset.
  await page.getByTestId("audit-preset-menu").click();
  await page.locator('[data-testid^="audit-preset-delete-"]').first().click();
  await page.getByTestId("audit-preset-menu").click();
  await expect(page.getByTestId("audit-preset-empty")).toBeVisible();
});
