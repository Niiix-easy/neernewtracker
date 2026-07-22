/**
 * E2E — colunas e metadados do Resumo CSV.
 *
 * Aplica filtros válidos e valida que o CSV exportado contém:
 *  - Cabeçalho de metadados com `jobId`, `exportedAt`, `attemptedFrom`,
 *    `attemptedTo`, `consideredAttempts`, `totalAttempts`.
 *  - Cabeçalho de colunas `section,key,count`.
 *  - Linhas de `status,*` para os 6 status esperados
 *    (total, running, sent, skipped, failed, missing).
 *  - Linhas `reason,<name>,<count>` (0 ou mais).
 *  - BOM UTF-8 no início.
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

test.describe("bg-csv — colunas e metadados do Resumo CSV", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("CSV exportado contém metadados, header e todas as linhas de status", async ({ page }) => {
    await loginAdmin(page);
    const jobId = `e2e-csv-cols-${Date.now()}`;
    const from = "2025-01-01T00:00";
    const to = "2025-12-31T23:59";
    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvfrom=${encodeURIComponent(from)}` +
      `&bgcsvto=${encodeURIComponent(to)}` +
      `&bgcsvreason=${encodeURIComponent("timeout,network")}` +
      `&bgcsvps=25`;
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    const btn = page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]');
    if (!(await btn.isEnabled().catch(() => false))) {
      test.skip(true, "export CSV não habilitado neste ambiente");
      return;
    }
    const dl = page.waitForEvent("download", { timeout: 10_000 }).catch(() => null);
    await btn.click();
    const download = await dl;
    expect(download).not.toBeNull();
    const path = await download!.path();
    expect(path).toBeTruthy();
    const fs = await import("node:fs/promises");
    const raw = await fs.readFile(path!, "utf8");

    // BOM UTF-8 preservado.
    expect(raw.charCodeAt(0)).toBe(0xfeff);
    const body = raw.slice(1);
    const lines = body.split("\n");

    // Linha 0: metadados (comentário `#` com jobId/intervalo).
    expect(lines[0].startsWith("#")).toBe(true);
    expect(lines[0]).toContain("kind=aggregated_summary");
    expect(lines[0]).toContain(`jobId=${jobId}`);
    expect(lines[0]).toContain("exportedAt=");
    expect(lines[0]).toContain("attemptedFrom=");
    expect(lines[0]).toContain("attemptedTo=");
    expect(lines[0]).toContain("consideredAttempts=");
    expect(lines[0]).toContain("totalAttempts=");

    // Linha 1: header.
    expect(lines[1]).toBe("section,key,count");

    // Linhas de status: exigimos as 6 chaves conhecidas.
    const statusKeys = ["total", "running", "sent", "skipped", "failed", "missing"];
    for (const k of statusKeys) {
      const re = new RegExp(`^status,${k},\\d+$`, "m");
      expect(body, `linha status,${k} deve existir`).toMatch(re);
    }

    // Se houver linhas de reason, devem seguir `reason,<key>,<num>`.
    const reasonLines = lines.filter((l) => l.startsWith("reason,"));
    for (const rl of reasonLines) {
      expect(rl).toMatch(/^reason,.+,\d+$/);
    }
  });
});
