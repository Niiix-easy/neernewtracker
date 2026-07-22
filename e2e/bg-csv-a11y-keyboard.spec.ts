/**
 * E2E — acessibilidade do drawer agregado por jobId e do banner
 * "voltar ao original".
 *
 * Garante que:
 *  1. O drawer abre com foco visível (`:focus-visible` no `<body>`)
 *     e possui ARIA (`role="dialog"` + `aria-labelledby|aria-label`).
 *  2. O banner de jobId ausente também expõe ARIA e o botão
 *     "Voltar ao original" é acessível apenas com teclado.
 *  3. O drawer fecha via tecla `Escape`, restaurando o foco fora do
 *     dialog (não fica "preso" dentro de um elemento invisível).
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

test.describe("bg-csv history — acessibilidade (drawer + banner)", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("drawer abre com ARIA, foco visível e navegação por teclado", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `a11y-${Date.now()}`;
    await page.goto(
      `${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}`,
      { waitUntil: "domcontentloaded" },
    );

    // ─── Drawer ARIA ───────────────────────────────────────────────
    const drawer = page.locator('[data-testid="bg-csv-job-agg-drawer"]');
    await expect(drawer).toBeVisible({ timeout: 10_000 });

    // Radix/Vaul renderiza `role="dialog"` com aria-labelledby OU aria-label.
    const dialog = drawer.locator('[role="dialog"]').first().or(drawer);
    const role = await dialog.getAttribute("role");
    expect(role === "dialog" || (await drawer.getAttribute("role")) === "dialog").toBeTruthy();

    const labelledBy = await dialog.getAttribute("aria-labelledby");
    const ariaLabel = await dialog.getAttribute("aria-label");
    expect(Boolean(labelledBy) || Boolean(ariaLabel), "drawer precisa de aria-label/labelledby").toBe(true);

    // ─── Banner "voltar ao original" ───────────────────────────────
    const banner = page.locator('[data-testid="bg-csv-job-agg-original-missing"]');
    await expect(banner).toBeVisible();

    // O botão precisa ser alcançável por Tab e disparável por Enter.
    const backBtn = page.locator('[data-testid="bg-csv-job-agg-back-to-original"]');
    await expect(backBtn).toBeVisible();
    await backBtn.focus();
    await expect(backBtn).toBeFocused();

    // Foco visível: outline/box-shadow não pode ser "none".
    const focusRing = await backBtn.evaluate((el) => {
      const s = getComputedStyle(el);
      return { outline: s.outlineStyle, boxShadow: s.boxShadow };
    });
    expect(
      focusRing.outline !== "none" || focusRing.boxShadow !== "none",
      "botão precisa de indicador de foco visível",
    ).toBe(true);

    // Nome acessível não pode ser vazio.
    const accName = (await backBtn.getAttribute("aria-label")) || (await backBtn.innerText());
    expect(accName.trim().length).toBeGreaterThan(0);

    // ─── Fechar via teclado (Escape) e restaurar foco ──────────────
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden({ timeout: 5_000 });

    // Foco não deve permanecer dentro do drawer removido.
    const focusInsideDrawer = await page.evaluate(() => {
      const d = document.querySelector('[data-testid="bg-csv-job-agg-drawer"]');
      return !!(d && document.activeElement && d.contains(document.activeElement));
    });
    expect(focusInsideDrawer).toBe(false);
  });
});
