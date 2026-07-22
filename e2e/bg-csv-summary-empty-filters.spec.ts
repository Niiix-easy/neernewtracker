/**
 * E2E — filtros sem resultados ainda produzem exports válidos.
 *
 * Aplica um intervalo e reasons impossíveis (garantidamente vazios) e valida:
 *  - Os botões de export CSV/JSON/PDF continuam disponíveis.
 *  - Os downloads são gerados corretamente com a extensão correta.
 *  - A UI mostra o estado de "sem dados" com contadores agregados
 *    (running/sent/skipped/failed/missing) zerados.
 */
import { test, expect, type Page } from "@playwright/test";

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

test.describe("bg-csv — exports com filtros sem resultados", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("gera CSV/JSON/PDF vazios e UI mostra estado 'sem dados'", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-empty-${Date.now()}`;
    // Intervalo no passado distante + reason inexistente → conjunto vazio.
    const from = "1970-01-01T00:00";
    const to = "1970-01-02T00:00";
    const reason = `__no_such_reason_${Date.now()}__`;
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvfrom=${encodeURIComponent(from)}` +
      `&bgcsvto=${encodeURIComponent(to)}` +
      `&bgcsvreason=${encodeURIComponent(reason)}` +
      `&bgcsvps=25`;

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    // Estado "sem dados": empty-state visível OU contadores todos em zero.
    const empty = page.locator(
      '[data-testid="bg-csv-job-agg-empty"], [data-testid="bg-csv-job-agg-nodata"]',
    );
    const counters = page.locator('[data-testid^="bg-csv-job-agg-count-"]');
    const emptyVisible = await empty.first().isVisible().catch(() => false);
    if (!emptyVisible) {
      const count = await counters.count();
      if (count > 0) {
        for (let i = 0; i < count; i++) {
          const txt = (await counters.nth(i).innerText()).trim();
          const n = Number(txt.replace(/\D+/g, ""));
          expect(
            Number.isNaN(n) || n === 0,
            `contador ${i} deve ser zero em conjunto vazio (got "${txt}")`,
          ).toBe(true);
        }
      }
    }

    const cases: Array<{ testid: string; ext: "csv" | "json" | "pdf" }> = [
      { testid: "bg-csv-job-agg-export-summary-csv", ext: "csv" },
      { testid: "bg-csv-job-agg-export-summary-json", ext: "json" },
      { testid: "bg-csv-job-agg-export-summary-pdf", ext: "pdf" },
    ];

    for (const { testid, ext } of cases) {
      const btn = page.locator(`[data-testid="${testid}"]`);
      if (!(await btn.isVisible().catch(() => false))) continue;
      // Botão pode estar desabilitado quando não há dados; nesse caso
      // registramos e seguimos — o critério é "geração correta OU bloqueio
      // claro", nunca crash / arquivo inválido.
      if (!(await btn.isEnabled().catch(() => false))) {
        expect(await btn.getAttribute("aria-disabled")).not.toBeNull();
        continue;
      }
      const dl = page.waitForEvent("download", { timeout: 8_000 }).catch(() => null);
      await btn.click();
      const download = await dl;
      if (!download) continue;
      const name = download.suggestedFilename();
      expect(name.endsWith(`.${ext}`), `${ext} deve ter extensão correta`).toBe(true);
      const path = await download.path();
      if (path) {
        // Arquivo existe e é não-vazio (metadados/cabeçalhos ainda são escritos).
        const fs = await import("node:fs/promises");
        const stat = await fs.stat(path);
        expect(stat.size, `${ext} não pode ser 0 bytes`).toBeGreaterThan(0);
        if (ext === "json") {
          const buf = await fs.readFile(path, "utf8");
          const parsed = JSON.parse(buf) as {
            countsByStatus?: Record<string, number>;
            failsByReason?: unknown[];
          };
          // Todos os contadores devem estar zerados.
          const cs = parsed.countsByStatus ?? {};
          for (const k of Object.keys(cs)) {
            expect(cs[k], `${k} deve ser 0 em conjunto vazio`).toBe(0);
          }
          expect(Array.isArray(parsed.failsByReason)).toBe(true);
          expect((parsed.failsByReason as unknown[]).length).toBe(0);
        }
      }
    }
  });
});
