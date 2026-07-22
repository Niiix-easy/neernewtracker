/**
 * E2E — edge cases dos parâmetros de URL `?bgcsvq` / `?bgcsvjob`.
 *
 * Cobre:
 *  1. `?bgcsvq=` vazio — a UI deve carregar em estado seguro (painel
 *     visível, sem crash) e a URL deve continuar navegável.
 *  2. Tokens `attemptedFrom:` / `attemptedTo:` com formato inválido —
 *     não devem quebrar o parser; o painel continua renderizando.
 *  3. Intervalo vazio (`from > to`) — UI segue coerente: painel visível,
 *     nenhuma exceção no console.
 *  4. Datas com sufixo de timezone (`Z` / `+00:00`) — aceitas sem crash.
 *
 * Após um reload adicional (sem parâmetros), a UI deve voltar ao estado
 * padrão (sem drawer aberto, sem banner de "jobId original ausente").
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

async function collectPageErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

test.describe("bg-csv history — edge cases dos tokens de URL", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  const cases: { name: string; q: string }[] = [
    { name: "query vazia", q: "" },
    { name: "attemptedFrom inválido", q: "attemptedFrom:not-a-date" },
    { name: "attemptedTo inválido", q: "attemptedTo:9999-99-99" },
    { name: "intervalo vazio (from > to)", q: "attemptedFrom:2025-12-31 attemptedTo:2025-01-01" },
    { name: "timezone Z", q: "attemptedFrom:2025-01-01T00:00:00Z attemptedTo:2025-01-02T00:00:00Z" },
    { name: "timezone +00:00", q: "attemptedFrom:2025-01-01T00:00:00+00:00" },
  ];

  for (const c of cases) {
    test(`hidrata com segurança: ${c.name}`, async ({ page }) => {
      const errors = await collectPageErrors(page);
      await loginAdmin(page);

      const url =
        `${BASE}/admin/audit-sensitive` +
        (c.q ? `?bgcsvq=${encodeURIComponent(c.q)}` : `?bgcsvq=`);

      await page.goto(url, { waitUntil: "domcontentloaded" });
      await expect(page.locator('[data-testid="bg-csv-history-panel"]')).toBeVisible({ timeout: 10_000 });

      // UI segue coerente após reload: reload sem parâmetros deve limpar estado.
      await page.goto(`${BASE}/admin/audit-sensitive`, { waitUntil: "domcontentloaded" });
      await expect(page.locator('[data-testid="bg-csv-history-panel"]')).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="bg-csv-job-agg-original-missing"]')).toHaveCount(0);

      // Nenhum erro de runtime deve ter escapado durante o teste.
      const fatal = errors.filter((e) => !/ResizeObserver|Non-passive|DevTools/i.test(e));
      expect(fatal, `erros no console: ${fatal.join("\n")}`).toEqual([]);
    });
  }
});
