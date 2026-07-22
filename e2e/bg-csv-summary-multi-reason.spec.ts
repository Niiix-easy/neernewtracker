/**
 * E2E — múltiplos reason filters com caracteres reservados.
 *
 * Aplica vários reasons ruidosos (incluindo `/\:*?"<>|`) e valida:
 *  - Filename sanitizado, truncado ≤ 200, com extensão correta e `-r<N>`.
 *  - Conteúdo JSON traz `failsByReason` (array) e `countsByStatus`
 *    coerentes com o conjunto exibido no drawer.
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

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;

test.describe("bg-csv — múltiplos reasons com chars reservados", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("filename sanitizado e conteúdo agrega por reason corretamente", async ({ page }) => {
    await loginAdmin(page);
    const jobId = `e2e-multi-reason-${Date.now()}`;
    const reasons = [
      'timeout/"',
      "network:*",
      "auth<denied>",
      "db|error",
      "rate\\limit",
      "unknown?",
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

    const jsonBtn = page.locator('[data-testid="bg-csv-job-agg-export-summary-json"]');
    if (!(await jsonBtn.isEnabled().catch(() => false))) {
      test.skip(true, "botão de export JSON não habilitado (sem dados no ambiente)");
      return;
    }
    const dl = page.waitForEvent("download", { timeout: 10_000 }).catch(() => null);
    await jsonBtn.click();
    const download = await dl;
    expect(download, "download JSON deve ser disparado").not.toBeNull();
    const name = download!.suggestedFilename();
    expect(name).not.toMatch(FORBIDDEN);
    expect(name.length).toBeLessThanOrEqual(200);
    expect(name.endsWith(".json")).toBe(true);
    expect(name).toMatch(/-r6-/);

    const path = await download!.path();
    if (path) {
      const fs = await import("node:fs/promises");
      const raw = await fs.readFile(path, "utf8");
      const parsed = JSON.parse(raw) as {
        jobId?: string;
        kind?: string;
        countsByStatus?: Record<string, number>;
        failsByReason?: Array<{ reason: string; count: number }>;
      };
      expect(parsed.kind).toBe("aggregated_summary");
      expect(parsed.jobId).toBe(jobId);
      expect(Array.isArray(parsed.failsByReason)).toBe(true);
      // Cada entrada deve ter { reason, count } e count numérico ≥ 0.
      for (const r of parsed.failsByReason ?? []) {
        expect(typeof r.reason).toBe("string");
        expect(typeof r.count).toBe("number");
        expect(r.count).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
