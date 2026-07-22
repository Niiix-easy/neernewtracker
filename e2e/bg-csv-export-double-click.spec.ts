/**
 * E2E — durante a geração de PDF/CSV/JSON, todos os botões de export
 * ficam desabilitados com `aria-busy="true"` e cliques repetidos NÃO
 * disparam um segundo download.
 */
import { test, expect, type Page, type Locator } from "@playwright/test";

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

async function assertNoSecondDownload(
  page: Page,
  active: Locator,
  others: Locator[],
) {
  // Cliques adicionais devem ser ignorados: nenhum download extra.
  let extras = 0;
  const handler = () => { extras++; };
  page.on("download", handler);
  // force:true — clica mesmo com pointer-events: none / disabled.
  await active.click({ force: true, trial: false }).catch(() => {});
  for (const o of others) await o.click({ force: true, trial: false }).catch(() => {});
  await page.waitForTimeout(400);
  page.off("download", handler);
  expect(extras, "nenhum download extra deve disparar").toBe(0);
}

test.describe("bg-csv — busy state impede segundo download", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  for (const kind of ["pdf", "csv", "json"] as const) {
    test(`export ${kind.toUpperCase()}: aria-busy + cliques repetidos não geram 2º download`, async ({
      page,
    }) => {
      await loginAdmin(page);

      const jobId = `e2e-dblclick-${kind}-${Date.now()}`;
      await page.goto(
        `${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}&bgcsvps=25`,
        { waitUntil: "domcontentloaded" },
      );
      await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
        timeout: 10_000,
      });

      const pdf = page.locator('[data-testid="bg-csv-job-agg-export-summary-pdf"]');
      const csv = page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]');
      const json = page.locator('[data-testid="bg-csv-job-agg-export-summary-json"]');
      const map = { pdf, csv, json } as const;
      const active = map[kind];
      const others = (["pdf", "csv", "json"] as const)
        .filter((k) => k !== kind)
        .map((k) => map[k]);

      // Conta downloads no total — deve terminar com exatamente 1.
      let total = 0;
      const dlPromise = page.waitForEvent("download");
      page.on("download", () => { total++; });

      await active.click();

      // aria-busy fica true rapidamente no ativo.
      await expect
        .poll(() => active.getAttribute("aria-busy"), { timeout: 2_000 })
        .toBe("true");
      for (const o of others) await expect(o).toBeDisabled();

      // Cliques repetidos enquanto ocupado → ignorados.
      await assertNoSecondDownload(page, active, others);

      const dl = await dlPromise;
      expect(dl.suggestedFilename()).toMatch(new RegExp(`\\.${kind}$`, "i"));

      // Retorno ao normal.
      await expect(active).toBeEnabled({ timeout: 5_000 });
      await expect(active).not.toHaveAttribute("aria-busy", "true");
      for (const o of others) await expect(o).toBeEnabled();

      // Espera curta para garantir estabilidade e confere total = 1.
      await page.waitForTimeout(300);
      expect(total, "exatamente 1 download").toBe(1);
    });
  }
});
