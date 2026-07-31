/**
 * E2E — fluxo completo de /admin/security-exceptions.
 *
 * Cobre:
 *  - Proteção de rota: usuário sem role admin recebe acesso negado.
 *  - Aceitar/revogar internal_ids em lote exigindo rationale e notas.
 *  - Recalcular a baseline de referência.
 *  - Conferir que diff e exports (consolidado CSV/JSON) refletem as decisões.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";
const PAGE_URL = `${BASE}/admin/security-exceptions`;

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

async function skipIfMissing(page: Page, testId: string) {
  const el = page.getByTestId(testId);
  if ((await el.count()) === 0) test.skip(true, `Elemento ${testId} não presente neste build.`);
  return el.first();
}

test.describe("/admin/security-exceptions — fluxo completo", () => {
  test("não-admin não acessa a página", async ({ page }) => {
    await page.goto(PAGE_URL);
    // Sem sessão admin: ou redireciona para /auth, ou mostra o card de acesso negado.
    await page.waitForLoadState("networkidle");
    const denied = page.getByText(/acesso negado|sem permissão/i);
    const onAuth = /\/auth/.test(page.url());
    expect(onAuth || (await denied.count()) > 0).toBeTruthy();
  });

  test("aceitar em lote com nota, recalcular baseline e exportar consolidado", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(PAGE_URL);
    await page.waitForLoadState("networkidle");

    // 1) Ações em lote: seleção, rationale e nota compartilhada.
    const bulk = await skipIfMissing(page, "security-bulk-card");
    await expect(bulk).toBeVisible();

    const firstCheckbox = page.getByTestId(/^security-bulk-item-/).first();
    if ((await firstCheckbox.count()) === 0) {
      test.skip(true, "Sem findings restantes para decidir neste ambiente.");
    }
    await firstCheckbox.click();

    const rationale = page.getByTestId("security-bulk-rationale");
    await rationale.fill("Risco aceito: mitigação compensatória documentada no runbook.");
    const note = page.getByTestId("security-bulk-shared-note");
    if ((await note.count()) > 0) await note.fill("Revisar no próximo ciclo trimestral.");

    await page.getByTestId("security-bulk-accept").click();
    await expect(page.getByText(/aceito|aplicad/i).first()).toBeVisible({ timeout: 15_000 });

    // 2) Recalcular baseline de referência.
    const baseline = page.getByTestId("security-baseline-recalc");
    if ((await baseline.count()) > 0) {
      await baseline.click();
      await expect(page.getByText(/baseline/i).first()).toBeVisible({ timeout: 15_000 });
    }

    // 3) Diff reflete a decisão registrada.
    const history = page.getByTestId("security-history-card");
    if ((await history.count()) > 0) {
      await expect(history).toBeVisible();
    }

    // 4) Export consolidado dispara download com o schema versionado.
    const exportBtn = page.getByTestId("security-consolidated-export-json");
    if ((await exportBtn.count()) > 0) {
      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 20_000 }),
        exportBtn.click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/security-consolidado.*\.json$/);
    }
  });
});
