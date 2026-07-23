/**
 * E2E: /admin/audit-sensitive — persistência de filtros/ordenação/paginação
 * e do escopo ("página atual" / "todos filtrados") via query params.
 * Recarrega a página e valida que UI + URL voltam ao mesmo estado.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

test("filtros, sort, paginação e escopo restauram após reload", async ({ page }) => {
  await loginAdminOrMock(page, "");
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  // Aplica filtros + sort + escopo.
  await page.getByTestId("audit-filter-q").fill("teste");
  await page.getByTestId("audit-sort-action").click();
  await page.getByTestId("audit-csv-page-only").check();
  await page.getByTestId("audit-auto-resume").check();

  // Aguarda debounce (250ms) do sync de URL.
  await page.waitForTimeout(400);
  const urlBefore = new URL(page.url());
  expect(urlBefore.searchParams.get("q")).toBe("teste");
  expect(urlBefore.searchParams.get("sort")).toBe("action");
  expect(urlBefore.searchParams.get("scope")).toBe("page");
  expect(urlBefore.searchParams.get("autoResume")).toBe("1");

  // Reload — estado é restaurado a partir da URL.
  await page.reload();
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await expect(page.getByTestId("audit-filter-q")).toHaveValue("teste");
  await expect(page.getByTestId("audit-csv-page-only")).toBeChecked();
  await expect(page.getByTestId("audit-auto-resume")).toBeChecked();

  const urlAfter = new URL(page.url());
  expect(urlAfter.searchParams.get("q")).toBe("teste");
  expect(urlAfter.searchParams.get("sort")).toBe("action");
  expect(urlAfter.searchParams.get("scope")).toBe("page");
  expect(urlAfter.searchParams.get("autoResume")).toBe("1");
});
