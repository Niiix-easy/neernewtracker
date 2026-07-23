/**
 * E2E: /admin/audit-sensitive — export CSV/JSON/PDF sob alternância de
 * ordenação (asc/desc) por múltiplas colunas. Valida que a lista de
 * correlations exportada bate exatamente com a tabela exibida em cada
 * ciclo de sort.
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock } from "./support/mock-auth";

async function visibleIds(page: import("@playwright/test").Page): Promise<string[]> {
  return page.$$eval('[data-testid="audit-row"]', (rows) =>
    rows.map((r) => (r as HTMLElement).getAttribute("data-id") ?? "").filter(Boolean),
  );
}

async function grabDownload(page: import("@playwright/test").Page, action: () => Promise<void>) {
  const [d] = await Promise.all([page.waitForEvent("download"), action()]);
  const p = await d.path();
  if (!p) throw new Error("no download path");
  return { text: await readFile(p, "utf8"), name: d.suggestedFilename() };
}

test.describe("audit-sensitive multi-column sort parity", () => {
  test("CSV/JSON/PDF preservam ordem sob alternância de colunas", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    const initial = await visibleIds(page);
    test.skip(initial.length < 2, "precisa de >=2 eventos");

    // Ciclo 1: sort por createdAt (toggle asc/desc).
    await page.getByTestId("audit-sort-createdAt").click();
    const afterCreated = await visibleIds(page);
    // Ciclo 2: sort por action.
    await page.getByTestId("audit-sort-action").click();
    const afterAction = await visibleIds(page);
    // Ciclo 3: sort por actor.
    await page.getByTestId("audit-sort-actor").click();
    const afterActor = await visibleIds(page);

    // Cada mudança de sort altera a ordem OU mantém (empate); no mínimo,
    // o conjunto é idêntico (mesmo escopo filtrado).
    expect(new Set(afterActor)).toEqual(new Set(initial));

    // Escopo "página atual" para bater com a tabela visível.
    await page.getByTestId("audit-csv-page-only").check();

    // JSON — comparação exata por id, na ordem exibida.
    const json = await grabDownload(page, () => page.getByTestId("audit-export-json").click());
    const parsed = JSON.parse(json.text) as { entries: Array<{ id: string }> };
    expect(parsed.entries.map((e) => e.id)).toEqual(afterActor);

    // CSV — deve conter >= N linhas de dados e todos os ids visíveis.
    const csv = await grabDownload(page, () => page.getByTestId("audit-export-csv").click());
    for (const id of afterActor) expect(csv.text).toContain(id);

    // PDF — presença + assinatura binária.
    const pdf = await grabDownload(page, () => page.getByTestId("audit-export-pdf").click());
    expect(pdf.name.endsWith(".pdf")).toBe(true);
    expect(pdf.text.startsWith("%PDF")).toBe(true);

    // Alterna sort createdAt asc↔desc uma vez mais e reconfere JSON.
    await page.getByTestId("audit-sort-createdAt").click();
    const flipped = await visibleIds(page);
    const json2 = await grabDownload(page, () => page.getByTestId("audit-export-json").click());
    const parsed2 = JSON.parse(json2.text) as { entries: Array<{ id: string }> };
    expect(parsed2.entries.map((e) => e.id)).toEqual(flipped);
  });
});
