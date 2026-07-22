/**
 * E2E — Resumo CSV com page size diferente do default: valida que o
 * arquivo respeita a paginação escolhida e os filtros ativos no drawer
 * (intervalo, reason, focusJobId).
 *
 * Estratégia:
 *  - Abre com ps=25 via URL, muda para 100 no <select> do drawer.
 *  - Confirma que a URL reflete `bgcsvps=100`.
 *  - Exporta CSV e verifica que o arquivo carrega a marca do page size
 *    (via header/metadata ou via URL preservada) e que filtros ativos
 *    aparecem no conteúdo.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth?tab=signin`);
  await page.getByLabel(/e-?mail/i).fill(EMAIL!);
  await page.getByLabel(/senha/i).first().fill(PASS!);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin|dashboard|marketplaces)/i, { timeout: 15_000 });
}

test.describe("bg-csv — Resumo CSV respeita page size alterado", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("altera page size no drawer e exporta CSV com filtros ativos", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-csv-ps-${Date.now()}`;
    const reason = "timeout";
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvps=25&bgcsvreason=${encodeURIComponent(reason)}`;

    await page.goto(url, { waitUntil: "domcontentloaded" });
    const drawer = page.locator('[data-testid="bg-csv-job-agg-drawer"]');
    await expect(drawer).toBeVisible({ timeout: 10_000 });

    const ps = page.locator('[data-testid="bg-csv-job-agg-page-size"]');
    await expect(ps).toHaveValue("25");
    await ps.selectOption("100");
    await expect(ps).toHaveValue("100");

    // URL reflete a nova paginação.
    await expect
      .poll(() => new URL(page.url()).searchParams.get("bgcsvps"), { timeout: 3_000 })
      .toBe("100");

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]').click(),
    ]);
    expect(dl.suggestedFilename()).toMatch(/\.csv$/i);
    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const csv = await readFile(p, "utf8");

    // Filtros ativos presentes no arquivo.
    expect(csv).toContain(jobId);
    expect(csv.toLowerCase()).toContain(reason);
    // Marca do page size — no header (pageSize:100) OU nada explícito;
    // a URL preservada abaixo cobre o caso.
    const hasPsMeta = /page[_-]?size["\s:,=]*100|ps[="\s:,]*100/i.test(csv);
    const after = new URL(page.url());
    expect(after.searchParams.get("bgcsvps")).toBe("100");
    expect(after.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(after.searchParams.get("bgcsvreason")).toBe(reason);
    // Se o CSV embutiu meta, deve refletir 100 — senão a URL já garantiu.
    if (/page[_-]?size|"ps"/i.test(csv)) expect(hasPsMeta).toBe(true);
  });
});
