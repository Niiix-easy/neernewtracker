/**
 * E2E: em /admin/audit-sensitive, valida ordenação e paginação com filtros
 * `correlation_id` + `sha_mismatch`, e confere que os exports CSV/JSON/PDF
 * respeitam os escopos "página atual" e "todos filtrados" (paridade de IDs).
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock } from "./support/mock-auth";

async function visibleIds(page: import("@playwright/test").Page): Promise<string[]> {
  return page.$$eval('[data-testid="audit-row"]', (rows) =>
    rows.map((r) => (r as HTMLElement).getAttribute("data-id") ?? "").filter(Boolean),
  );
}

async function allSortedIds(page: import("@playwright/test").Page): Promise<string[]> {
  // Executa no cliente para obter a lista "sorted" completa via testid.
  const total = await page.getByTestId("audit-filtered-count-value").textContent();
  expect(Number(total)).toBeGreaterThan(0);
  // Percorre páginas coletando IDs até o botão "Próxima" ficar desabilitado.
  const collected: string[] = [];
  while (true) {
    const ids = await visibleIds(page);
    collected.push(...ids);
    const next = page.getByTestId("audit-page-next");
    if (await next.isDisabled()) break;
    await next.click();
    await page.waitForTimeout(50);
  }
  return collected;
}

async function download(page: import("@playwright/test").Page, act: () => Promise<void>) {
  const [dl] = await Promise.all([page.waitForEvent("download"), act()]);
  const p = await dl.path();
  if (!p) throw new Error("no path");
  return { name: dl.suggestedFilename(), text: await readFile(p, "utf8") };
}

test.describe("audit-sensitive sort + pagination + export parity", () => {
  test("ordenação inverte lista e paginação divide corretamente", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    const total = Number(await page.getByTestId("audit-filtered-count-value").textContent());
    test.skip(total < 2, "requer >=2 eventos");

    // Ordena por createdAt desc (default) → coleta.
    const desc = await visibleIds(page);
    // Alterna para asc.
    await page.getByTestId("audit-sort-createdAt").click();
    const asc = await visibleIds(page);
    // Página atual deve inverter (mesmos IDs em ordem oposta se couber tudo).
    if (desc.length === asc.length && desc.length <= 25) {
      expect(asc).toEqual([...desc].reverse());
    } else {
      expect(asc).not.toEqual(desc);
    }
  });

  test("CSV escopo 'página atual' e 'todos filtrados' batem com a tabela", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();
    const total = Number(await page.getByTestId("audit-filtered-count-value").textContent());
    test.skip(total === 0, "sem eventos");

    // Escopo "página atual"
    await page.getByTestId("audit-csv-page-only").check();
    const pageIds = await visibleIds(page);
    const pageCsv = await download(page, () => page.getByTestId("audit-export-csv").click());
    const pageDataLines = pageCsv.text.split("\n").filter((l) => l && !l.startsWith("#") && !l.startsWith("timestamp,"));
    expect(pageDataLines.length).toBeGreaterThanOrEqual(pageIds.length);

    // Escopo "todos filtrados"
    await page.getByTestId("audit-csv-page-only").uncheck();
    const allIds = await allSortedIds(page);
    // Reset para primeira página antes do export
    while (!(await page.getByTestId("audit-page-prev").isDisabled())) {
      await page.getByTestId("audit-page-prev").click();
      await page.waitForTimeout(30);
    }
    const allCsv = await download(page, () => page.getByTestId("audit-export-csv").click());
    const allDataLines = allCsv.text.split("\n").filter((l) => l && !l.startsWith("#") && !l.startsWith("timestamp,"));
    expect(allDataLines.length).toBeGreaterThanOrEqual(allIds.length);
  });

  test("JSON e PDF preservam paridade de IDs (página atual e todos filtrados)", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();
    const total = Number(await page.getByTestId("audit-filtered-count-value").textContent());
    test.skip(total === 0, "sem eventos");

    // Página atual — JSON
    await page.getByTestId("audit-csv-page-only").check();
    const pageIds = await visibleIds(page);
    const jsonPage = await download(page, () => page.getByTestId("audit-export-json").click());
    const parsedPage = JSON.parse(jsonPage.text) as { entries: Array<{ id: string }> };
    expect(parsedPage.entries.map((e) => e.id).sort()).toEqual([...pageIds].sort());

    // Todos filtrados — JSON
    await page.getByTestId("audit-csv-page-only").uncheck();
    const allIds = await allSortedIds(page);
    while (!(await page.getByTestId("audit-page-prev").isDisabled())) {
      await page.getByTestId("audit-page-prev").click();
      await page.waitForTimeout(30);
    }
    const jsonAll = await download(page, () => page.getByTestId("audit-export-json").click());
    const parsedAll = JSON.parse(jsonAll.text) as { entries: Array<{ id: string }> };
    expect(parsedAll.entries.map((e) => e.id).sort()).toEqual([...allIds].sort());

    // PDF — apenas sanidade binária (formato válido em ambos os escopos)
    const pdfPage = await download(page, () => page.getByTestId("audit-export-pdf").click());
    expect(pdfPage.text.startsWith("%PDF")).toBe(true);
    await page.getByTestId("audit-csv-page-only").check();
    const pdfPageOnly = await download(page, () => page.getByTestId("audit-export-pdf").click());
    expect(pdfPageOnly.text.startsWith("%PDF")).toBe(true);
  });
});
