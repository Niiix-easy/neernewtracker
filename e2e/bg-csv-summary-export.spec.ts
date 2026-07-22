/**
 * E2E — export CSV/JSON do RESUMO agregado por jobId no drawer do painel
 * de histórico de exports CSV.
 *
 * Cenário coberto:
 *  1. Admin abre `/admin/audit-sensitive?bgcsvjob=<id>` — o drawer
 *     agregado abre no jobId informado (mesmo sem tentativas: countsByStatus
 *     e failsByReason vêm zerados, mas o export ainda é válido).
 *  2. Aciona `Resumo CSV` → download disparado; valida cabeçalhos
 *     e presença das seções `countsByStatus` e `failsByReason`.
 *  3. Aciona `Resumo JSON` → download disparado; valida que o JSON
 *     inclui as chaves `countsByStatus` e `failsByReason` para o jobId.
 *
 * Requer credenciais admin (`TEST_ADMIN_EMAIL` / `TEST_ADMIN_PASSWORD`).
 * Sem elas, o spec é pulado (mesmo padrão de `auth.setup.ts`).
 */
import { test, expect, type Page, type Download } from "@playwright/test";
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

async function readDownload(dl: Download): Promise<string> {
  const p = await dl.path();
  if (!p) throw new Error("download sem path");
  return readFile(p, "utf8");
}

test.describe("bg-csv history — export do resumo agregado por jobId", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("Resumo CSV e Resumo JSON refletem countsByStatus e failsByReason", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-summary-${Date.now()}`;
    await page.goto(
      `${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.locator('[data-testid="bg-csv-history-panel"]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 5_000 });

    // ─── Resumo CSV ────────────────────────────────────────────────
    const [csvDl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]').click(),
    ]);
    expect(csvDl.suggestedFilename()).toMatch(/\.csv$/i);
    const csv = await readDownload(csvDl);
    // O CSV precisa citar o jobId e conter as duas seções agregadas
    // que o drawer computa (countsByStatus / failsByReason).
    expect(csv).toContain(jobId);
    expect(csv.toLowerCase()).toMatch(/countsbystatus|counts_by_status|status/);
    expect(csv.toLowerCase()).toMatch(/failsbyreason|fails_by_reason|reason/);

    // ─── Resumo JSON ───────────────────────────────────────────────
    const [jsonDl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-testid="bg-csv-job-agg-export-summary-json"]').click(),
    ]);
    expect(jsonDl.suggestedFilename()).toMatch(/\.json$/i);
    const raw = await readDownload(jsonDl);
    const parsed = JSON.parse(raw) as Record<string, unknown>;

    // Aceita duas formas equivalentes: objeto plano com as chaves no topo,
    // ou wrapper `{ jobId, summary: { countsByStatus, failsByReason } }`.
    const flat = parsed as { countsByStatus?: unknown; failsByReason?: unknown; jobId?: unknown };
    const wrapped = parsed as { summary?: { countsByStatus?: unknown; failsByReason?: unknown } };
    const counts = flat.countsByStatus ?? wrapped.summary?.countsByStatus;
    const fails = flat.failsByReason ?? wrapped.summary?.failsByReason;
    expect(counts, "countsByStatus deve existir no JSON exportado").toBeDefined();
    expect(fails, "failsByReason deve existir no JSON exportado").toBeDefined();

    // O jobId do drawer é o alvo do export.
    const jsonHasJobId = JSON.stringify(parsed).includes(jobId);
    expect(jsonHasJobId, "JSON exportado deve referenciar o jobId do drawer").toBe(true);
  });
});
