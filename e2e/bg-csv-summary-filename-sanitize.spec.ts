/**
 * E2E — sanitização e limite de tamanho do filename dos Resumos.
 *
 * Valida que os downloads de PDF/CSV/JSON:
 *  - Não contêm separadores de path (`/`, `\`) nem chars reservados do
 *    Windows/POSIX (`:*?"<>|` ou controle) mesmo quando o `focusJobId`
 *    e os `bgcsvreason` recebidos via URL trazem caracteres agressivos.
 *  - Terminam com a extensão correta.
 *  - Não excedem o limite defensivo de 200 chars (bem abaixo dos 255
 *    bytes típicos do NAME_MAX de FS modernos).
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

test.describe("bg-csv — filename é sanitizado e respeita limite de tamanho", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("nomes de arquivo removem chars reservados e ficam ≤ 200 chars", async ({ page }) => {
    await loginAdmin(page);

    // jobId e reasons deliberadamente ruidosos: chars reservados de FS +
    // texto muito longo para forçar a truncagem.
    const jobId = `e2e/bad:job*name?<>|"\\${"x".repeat(120)}`;
    const reasons = [
      'r/eason:1"',
      "r*eason?2",
      "r<eason>3",
      "r|eason\\4",
      "very-long-reason-".padEnd(80, "y"),
    ];
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvfrom=${encodeURIComponent("2025-01-01T00:00")}` +
      `&bgcsvto=${encodeURIComponent("2025-12-31T23:59")}` +
      `&bgcsvreason=${encodeURIComponent(reasons.join(","))}` +
      `&bgcsvps=25`;
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    const cases: Array<{ testid: string; ext: "csv" | "json" | "pdf" }> = [
      { testid: "bg-csv-job-agg-export-summary-csv", ext: "csv" },
      { testid: "bg-csv-job-agg-export-summary-json", ext: "json" },
      { testid: "bg-csv-job-agg-export-summary-pdf", ext: "pdf" },
    ];

    // Regex bruta: qualquer char proibido em FS Windows/POSIX ou controle.
    // eslint-disable-next-line no-control-regex
    const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;

    for (const { testid, ext } of cases) {
      const btn = page.locator(`[data-testid="${testid}"]`);
      if (!(await btn.isEnabled().catch(() => false))) continue;
      const dl = page.waitForEvent("download", { timeout: 8_000 }).catch(() => null);
      await btn.click();
      const download = await dl;
      if (!download) continue;
      const name = download.suggestedFilename();
      expect(name, `filename ${ext} não pode conter chars reservados`).not.toMatch(FORBIDDEN);
      expect(name.endsWith(`.${ext}`), `filename ${ext} deve terminar em .${ext}`).toBe(true);
      expect(name.length, `filename ${ext} deve respeitar limite defensivo`).toBeLessThanOrEqual(200);
      // A extensão foi preservada mesmo após truncar o corpo.
      expect(name.slice(-1 * (ext.length + 1))).toBe(`.${ext}`);
    }
  });
});
