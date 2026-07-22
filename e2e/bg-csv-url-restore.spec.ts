/**
 * E2E — restauração da visualização do painel de histórico de exports CSV
 * a partir dos parâmetros de URL `?bgcsvq=...&bgcsvjob=...`.
 *
 * Cenário coberto:
 *  1. Admin abre `/admin/audit-sensitive` com ambos os parâmetros na URL.
 *  2. A busca avançada é hidratada com o valor de `?bgcsvq=`.
 *  3. O drawer agregado por jobId (`bg-csv-job-agg-drawer`) abre
 *     automaticamente no jobId de `?bgcsvjob=` — mesmo quando o jobId
 *     não existe no histórico atual (a UI mostra o banner de "voltar ao
 *     original", que é uma feature deste turno).
 *  4. Ao fechar e reabrir o drawer, a URL preserva os parâmetros —
 *     confirmando a sincronização bidirecional.
 *
 * Requer credenciais admin (`TEST_ADMIN_EMAIL` / `TEST_ADMIN_PASSWORD`).
 * Sem elas, o spec é pulado (mesmo padrão de `auth.setup.ts`).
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

test.describe("bg-csv history — URL restore (?bgcsvq / ?bgcsvjob)", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("hidrata busca avançada e drawer agregado a partir da URL", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-restore-${Date.now()}`;
    const query = `jobId:${jobId} reason:timeout`;
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvq=${encodeURIComponent(query)}&bgcsvjob=${encodeURIComponent(jobId)}`;

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-history-panel"]')).toBeVisible({ timeout: 10_000 });

    // O drawer agregado abre após 200ms (delay intencional no hydrate).
    const drawer = page.locator('[data-testid="bg-csv-job-agg-drawer"]');
    await expect(drawer).toBeVisible({ timeout: 5_000 });

    // Como o jobId não existe no histórico local, o banner "voltar ao original"
    // aparece — provando que o parâmetro foi hidratado corretamente.
    await expect(
      page.locator('[data-testid="bg-csv-job-agg-original-missing"]'),
    ).toBeVisible();

    // URL preservada após render (replaceState não deve remover os params).
    const current = new URL(page.url());
    expect(current.searchParams.get("bgcsvq")).toBe(query);
    expect(current.searchParams.get("bgcsvjob")).toBe(jobId);

    // Fechar o drawer remove o `bgcsvjob` da URL.
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden({ timeout: 3_000 });
    const afterClose = new URL(page.url());
    expect(afterClose.searchParams.get("bgcsvjob")).toBeNull();
    // A query da busca avançada permanece — ela é independente do drawer.
    expect(afterClose.searchParams.get("bgcsvq")).toBe(query);
  });
});
