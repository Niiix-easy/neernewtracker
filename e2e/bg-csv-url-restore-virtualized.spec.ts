/**
 * E2E — restauração de `?bgcsvjob=<id>` com resultados paginados/virtualizados.
 *
 * O painel `bg-csv-history-panel` usa carregamento incremental
 * (IntersectionObserver) e virtualização parcial. Ao recarregar com
 * `?bgcsvjob=<id>` e uma ordenação aplicada via `?bgcsvq=` contendo
 * o token de ordenação, esperamos que:
 *  1. O painel renderize normalmente.
 *  2. O drawer agregado abra automaticamente no jobId da URL.
 *  3. A linha correspondente (se existir no histórico) fique destacada
 *     via `data-highlight="true"` OU o banner "original ausente" apareça
 *     quando o jobId não existir no conjunto atual.
 *  4. A ordem visual das linhas seja idêntica entre o primeiro load e
 *     o reload (nenhuma reordenação inesperada por causa da hidratação).
 *
 * Requer credenciais admin. Sem elas, o spec é pulado.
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

async function snapshotRowOrder(page: Page): Promise<string[]> {
  return page.locator('[data-testid="bg-csv-history-row"]').evaluateAll((els) =>
    els.map((el) => (el.getAttribute("data-jobid") || el.textContent || "").trim()).slice(0, 20),
  );
}

test.describe("bg-csv history — ?bgcsvjob com paginação/virtualização", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("restaura drawer + linha destacada + ordenação após reload", async ({ page }) => {
    await loginAdmin(page);

    // Primeiro load: baseline (sem params) para capturar a ordem.
    await page.goto(`${BASE}/admin/audit-sensitive`, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-history-panel"]')).toBeVisible({ timeout: 10_000 });

    // Rola o painel para forçar hidratação de linhas virtualizadas.
    await page.evaluate(() => window.scrollBy(0, 800));
    await page.waitForTimeout(300);

    const orderBefore = await snapshotRowOrder(page);
    const rowCount = orderBefore.length;

    // Escolhe um jobId real (se houver) — senão usa um sintético (banner "ausente").
    const firstRow = page.locator('[data-testid="bg-csv-history-row"]').first();
    let targetJob = `virt-missing-${Date.now()}`;
    if (rowCount > 0) {
      const fromAttr = await firstRow.getAttribute("data-jobid");
      if (fromAttr) targetJob = fromAttr;
    }

    // Reload com `?bgcsvjob=<id>` e uma ordenação explícita via `?bgcsvq=`.
    await page.goto(
      `${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(targetJob)}&bgcsvq=${encodeURIComponent("sort:createdAt")}`,
      { waitUntil: "domcontentloaded" },
    );

    await expect(page.locator('[data-testid="bg-csv-history-panel"]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 5_000 });

    // Ou a linha alvo aparece destacada, ou o banner "original ausente" indica
    // que o jobId da URL não existe no conjunto atual — ambos são estados válidos.
    const highlighted = page.locator(
      `[data-testid="bg-csv-history-row"][data-jobid="${targetJob}"][data-highlight="true"]`,
    );
    const missing = page.locator('[data-testid="bg-csv-job-agg-original-missing"]');
    const seenHighlight = await highlighted.count();
    const seenMissing = await missing.count();
    expect(seenHighlight + seenMissing).toBeGreaterThan(0);

    // Ordenação preservada: as primeiras linhas devem manter a mesma sequência
    // (a hidratação por URL não deve reordenar o conjunto renderizado).
    if (rowCount > 0) {
      await page.evaluate(() => window.scrollBy(0, 800));
      await page.waitForTimeout(300);
      const orderAfter = await snapshotRowOrder(page);
      const commonLen = Math.min(orderBefore.length, orderAfter.length, 10);
      expect(orderAfter.slice(0, commonLen)).toEqual(orderBefore.slice(0, commonLen));
    }
  });
});
