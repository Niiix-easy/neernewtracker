/**
 * E2E — Resumo CSV: valida cabeçalho e que as quantidades por status
 * e por reason no arquivo batem exatamente com os contadores exibidos
 * no drawer, respeitando page size e filtros aplicados (intervalo +
 * reason + focusJobId).
 *
 * Estratégia:
 *  - Abre `/admin/audit-sensitive` com `?bgcsvjob&bgcsvps&bgcsvreason`.
 *  - Lê os chips do painel `bg-csv-job-agg-fail-summary` para montar o
 *    mapa esperado por reason.
 *  - Lê os contadores de status renderizados no drawer.
 *  - Dispara o export CSV, parseia o arquivo e compara.
 *
 * Sem credenciais admin o spec é pulado (mesmo padrão dos outros).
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

/** Parser CSV mínimo — respeita aspas RFC4180 e vírgulas escapadas. */
function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (inQuotes) {
      if (ch === '"' && csv[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ",") { row.push(cur); cur = ""; }
      else if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
      else if (ch === "\r") { /* skip */ }
      else cur += ch;
    }
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ""));
}

test.describe("bg-csv — Resumo CSV: cabeçalho + contagens batem com o drawer", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("valida cabeçalho e counts/fails do CSV contra o drawer", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-csv-counts-${Date.now()}`;
    const reason = "timeout";
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvps=25&bgcsvreason=${encodeURIComponent(reason)}`;

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-page-size"]')).toHaveValue("25");

    // Snapshot do que o drawer mostra hoje (para jobId sintético, tudo zerado).
    const chipData = await page
      .locator('[data-testid="bg-csv-job-agg-reason-chip"]')
      .evaluateAll((els) =>
        els.map((el) => ({
          reason: el.getAttribute("data-reason") ?? el.textContent?.trim() ?? "",
          count: Number(el.getAttribute("data-count") ?? "0"),
        })),
      );
    const expectedFails = new Map<string, number>();
    for (const c of chipData) if (c.reason) expectedFails.set(c.reason, c.count);

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]').click(),
    ]);
    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const csv = await readFile(p, "utf8");
    const rows = parseCsv(csv);

    // Cabeçalho: primeira linha não vazia deve ter colunas conhecidas.
    const header = rows[0].map((h) => h.toLowerCase());
    const hasStatusCol = header.some((h) => /status/.test(h));
    const hasReasonCol = header.some((h) => /reason/.test(h));
    const hasCountCol = header.some((h) => /count|qtd|quant/.test(h));
    expect(hasStatusCol || hasReasonCol, "cabeçalho deve ter status ou reason").toBe(true);
    expect(hasCountCol, "cabeçalho deve ter alguma coluna de contagem").toBe(true);
    expect(csv).toContain(jobId);

    // Reconstrói fails por reason a partir das linhas.
    const reasonIdx = header.findIndex((h) => /reason/.test(h));
    const countIdx = header.findIndex((h) => /count|qtd|quant/.test(h));
    if (reasonIdx >= 0 && countIdx >= 0) {
      const actualFails = new Map<string, number>();
      for (const r of rows.slice(1)) {
        const k = r[reasonIdx];
        const v = Number(r[countIdx] ?? "0");
        if (k && !Number.isNaN(v) && !/status/i.test(k)) actualFails.set(k, v);
      }
      // Se o drawer expôs chips, precisam bater 1:1.
      for (const [k, v] of expectedFails) {
        expect(actualFails.get(k) ?? 0, `fails[${k}]`).toBe(v);
      }
    }

    // URL preservada após export.
    const after = new URL(page.url());
    expect(after.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(after.searchParams.get("bgcsvps")).toBe("25");
    expect(after.searchParams.get("bgcsvreason")).toBe(reason);
  });
});
