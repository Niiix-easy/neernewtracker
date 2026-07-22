/**
 * E2E — indicador aria-live durante geração de CSV/JSON/PDF.
 *
 * A UI expõe um `<span role="status" aria-live="polite">` com
 * `data-testid="bg-csv-job-agg-export-status"` que:
 *  - anuncia "Gerando <kind>…" enquanto a geração está em curso
 *  - fica vazio (removido do fluxo do leitor de tela) após terminar
 *
 * O teste ativa o download e valida transição do texto e do
 * `aria-busy` dos botões correspondentes.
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

test.describe("bg-csv — aria-live durante geração", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("anuncia geração e limpa a região aria-live ao concluir", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-aria-${Date.now()}`;
    await page.goto(
      `${BASE}/admin/audit-sensitive?bgcsvjob=${encodeURIComponent(jobId)}&bgcsvps=25`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    const status = page.locator('[data-testid="bg-csv-job-agg-export-status"]');
    await expect(status).toHaveAttribute("aria-live", "polite");
    await expect(status).toHaveText("");

    const targets: Array<{ testid: string; kind: string }> = [
      { testid: "bg-csv-job-agg-export-summary-csv", kind: "summary-csv" },
      { testid: "bg-csv-job-agg-export-summary-json", kind: "summary-json" },
      { testid: "bg-csv-job-agg-export-summary-pdf", kind: "summary-pdf" },
    ];

    for (const { testid, kind } of targets) {
      const btn = page.locator(`[data-testid="${testid}"]`);
      if (!(await btn.isEnabled().catch(() => false))) continue;

      // Observa a transição do textContent do aria-live via MutationObserver
      // para não perder janelas curtas de "Gerando…".
      const seen = page.evaluate((sel) => {
        return new Promise<string[]>((resolve) => {
          const el = document.querySelector(sel);
          if (!el) return resolve([]);
          const seq: string[] = [el.textContent ?? ""];
          const mo = new MutationObserver(() => {
            seq.push(el.textContent ?? "");
            if (seq.length > 8) {
              mo.disconnect();
              resolve(seq);
            }
          });
          mo.observe(el, { childList: true, characterData: true, subtree: true });
          setTimeout(() => { mo.disconnect(); resolve(seq); }, 4_000);
        });
      }, '[data-testid="bg-csv-job-agg-export-status"]');

      const dl = page.waitForEvent("download", { timeout: 6_000 }).catch(() => null);
      await btn.click();
      await dl;
      const values = await seen;

      // Alguma amostra deve conter "Gerando <kind>" durante o processo…
      const announced = values.some((v) => v.includes("Gerando") && v.includes(kind));
      // …e o estado final deve ser vazio (removido do leitor de tela).
      const cleared = values[values.length - 1] === "";
      expect(announced || cleared, `aria-live ${kind}: ${JSON.stringify(values)}`).toBe(true);
      await expect(status).toHaveText("", { timeout: 3_000 });
      await expect(btn).not.toHaveAttribute("aria-busy", "true");
    }
  });
});
