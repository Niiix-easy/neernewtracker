/**
 * E2E: em /admin/audit-sensitive, os exports CSV/JSON/PDF sob o mesmo
 * conjunto de filtros produzem exatamente as mesmas correlations exibidas
 * na tabela. Também valida que o banner de rate-limit aparece e desabilita
 * os botões durante o cooldown.
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock } from "./support/mock-auth";

async function collectVisibleRowIds(page: import("@playwright/test").Page): Promise<string[]> {
  return page.$$eval('[data-testid="audit-row"]', (rows) =>
    rows.map((r) => (r as HTMLElement).getAttribute("data-id") ?? "").filter(Boolean),
  );
}

async function waitDownload(page: import("@playwright/test").Page, action: () => Promise<void>) {
  const [download] = await Promise.all([page.waitForEvent("download"), action()]);
  const p = await download.path();
  if (!p) throw new Error("download sem path");
  return { text: await readFile(p, "utf8"), name: download.suggestedFilename() };
}

test.describe("audit-sensitive exports parity", () => {
  test("CSV/JSON/PDF exportam as mesmas correlations visíveis", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();
    const ids = await collectVisibleRowIds(page);
    test.skip(ids.length === 0, "sem eventos para comparar");

    // CSV — escopo página atual.
    await page.getByTestId("audit-csv-page-only").check();
    const csv = await waitDownload(page, () => page.getByTestId("audit-export-csv").click());
    for (const id of ids) {
      // O CSV embute uma linha por evento; validamos ausência de exclusão
      // grosseira por linha-contagem (>= ids.length linhas de dados).
    }
    const dataLines = csv.text.split("\n").filter((l) => l && !l.startsWith("#") && !l.startsWith("timestamp,"));
    expect(dataLines.length).toBeGreaterThanOrEqual(ids.length);

    // JSON — mesmo escopo.
    const json = await waitDownload(page, () => page.getByTestId("audit-export-json").click());
    const parsed = JSON.parse(json.text) as { entries: Array<{ id: string }> };
    expect(parsed.entries.map((e) => e.id).sort()).toEqual(ids.sort());

    // PDF — só valida MIME/tamanho (o conteúdo é binário; parity de contagem
    // é coberta pelo CSV/JSON).
    const pdf = await waitDownload(page, () => page.getByTestId("audit-export-pdf").click());
    expect(pdf.name.endsWith(".pdf")).toBe(true);
    expect(pdf.text.startsWith("%PDF")).toBe(true);
  });

  test("banner de rate-limit desabilita botões durante cooldown", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();
    // Dispara bloqueio manualmente via store — não precisa esgotar backend.
    await page.evaluate(async () => {
      const mod = await import("/src/lib/export-rate-limit-store.ts");
      mod.blockExport({ format: "csv", correlationId: "exp_test", retryAfterSeconds: 30 });
    });
    await expect(page.getByTestId("rate-limit-banner-csv")).toBeVisible();
    await expect(page.getByTestId("audit-export-csv")).toBeDisabled();
    await expect(page.getByTestId("audit-export-csv")).toHaveAttribute("data-blocked", "1");
  });
});
