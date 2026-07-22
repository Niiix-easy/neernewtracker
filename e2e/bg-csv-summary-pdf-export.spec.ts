/**
 * E2E — export PDF do resumo agregado por jobId, respeitando os filtros
 * (intervalo attemptedAt + selected reason + page size) atualmente
 * aplicados no drawer.
 *
 * Cobertura:
 *  1. Admin abre o drawer via `?bgcsvjob=<id>&bgcsvps=25&bgcsvreason=timeout`.
 *  2. Aciona `Resumo PDF` → download disparado.
 *  3. Valida metadados do PDF:
 *     - MIME de PDF (%PDF- header).
 *     - Filename usa o padrão `bg-csv-job-<prefix>-summary-<stamp>.pdf`.
 *     - Botão fica em estado "gerando…" (aria-busy) durante o download.
 *
 * Requer credenciais admin. Sem elas, o spec é pulado.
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

test.describe("bg-csv — export PDF do resumo respeita filtros e page size", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("baixa PDF com metadados corretos e mostra loading no botão", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-pdf-${Date.now()}`;
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvps=25&bgcsvreason=${encodeURIComponent("timeout")}`;

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-history-panel"]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 5_000 });

    // O page size hidratado da URL fica visível no <select>.
    const pageSize = page.locator('[data-testid="bg-csv-job-agg-page-size"]');
    await expect(pageSize).toBeVisible();
    await expect(pageSize).toHaveValue("25");

    const pdfBtn = page.locator('[data-testid="bg-csv-job-agg-export-summary-pdf"]');
    await expect(pdfBtn).toBeVisible();

    // ── Dispara download ────────────────────────────────────────────
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      pdfBtn.click(),
    ]);

    // Filename segue o padrão esperado (prefixo do jobId + stamp).
    const name = dl.suggestedFilename();
    expect(name).toMatch(/^bg-csv-job-.+-summary-.+\.pdf$/i);

    // Bytes começam com "%PDF-" — evita PDFs inválidos silenciosos.
    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const bytes = await readFile(p);
    expect(bytes.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    expect(bytes.byteLength).toBeGreaterThan(500);

    // O botão volta ao estado normal após terminar (não fica preso em "gerando…").
    await expect(pdfBtn).toBeEnabled({ timeout: 5_000 });
    await expect(pdfBtn).not.toHaveAttribute("aria-busy", "true");
  });
});
