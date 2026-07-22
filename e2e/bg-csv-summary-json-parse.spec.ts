/**
 * E2E — baixa Resumo JSON, valida filename sanitizado/truncado e faz parse
 * confirmando interval, jobId e agregações por reason.
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;

test.describe("bg-csv — Resumo JSON: parse + filename sanitizado + truncado", () => {
  test.skip(!MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1");

  test("filename limpo/truncado e payload com interval/jobId/failsByReason", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    // jobId longo com caracteres reservados p/ forçar sanitização + truncamento
    const jobIdRaw = `e2e-json-parse-${"x".repeat(80)}/*?"<>|-${Date.now()}`;
    const reasons = ['time"out', "net/err", "db:lock*", "auth?bad", "quota|hit", "unknown<>"];
    const from = "2025-05-01";
    const to = "2025-05-31";

    const url = new URL(`${BASE}/admin/audit-sensitive`);
    url.searchParams.set("bgcsvjob", jobIdRaw);
    url.searchParams.set("bgcsvps", "50");
    url.searchParams.set("bgcsvfrom", from);
    url.searchParams.set("bgcsvto", to);
    for (const r of reasons) url.searchParams.append("bgcsvreason", r);

    await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 15_000,
    });

    const btn = page.locator('[data-testid="bg-csv-job-agg-export-summary-json"]');
    const [dl] = await Promise.all([page.waitForEvent("download"), btn.click()]);

    // 1) filename sanitizado + truncado + extensão preservada
    const name = dl.suggestedFilename();
    expect(name, "sem chars reservados").not.toMatch(FORBIDDEN);
    expect(name.endsWith(".json"), "extensão .json preservada").toBe(true);
    expect(name.length, "≤ 200 chars").toBeLessThanOrEqual(200);
    // deve conter tag de reason count
    expect(name).toMatch(/-r\d+/);
    // sufixo hash `~[a-z0-9]{7}` presente por causa da truncagem
    expect(name).toMatch(/~[a-z0-9]{7}\.json$/);

    // 2) payload parseável
    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const raw = await readFile(p, "utf8");
    const doc = JSON.parse(raw);

    // 3) metadados obrigatórios
    expect(doc.kind).toBe("aggregated_summary");
    expect(typeof doc.jobId).toBe("string");
    expect(doc.jobId).toBe(jobIdRaw); // payload preserva jobId cru
    expect(doc.interval, "interval presente").toBeTruthy();
    expect(typeof doc.interval.attemptedFrom).toBe("string");
    expect(typeof doc.interval.attemptedTo).toBe("string");
    expect(doc.interval.attemptedFrom).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(doc.interval.attemptedTo).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    // 4) countsByStatus contém as 6 chaves obrigatórias, todas numéricas
    expect(doc.countsByStatus).toBeTruthy();
    for (const k of ["total", "running", "sent", "skipped", "failed", "missing"]) {
      expect(Number.isFinite(doc.countsByStatus[k]), `countsByStatus.${k} numérico`).toBe(true);
    }

    // 5) failsByReason: array com { reason, count } válidos
    expect(Array.isArray(doc.failsByReason)).toBe(true);
    for (const row of doc.failsByReason) {
      expect(typeof row.reason).toBe("string");
      expect(row.reason.length).toBeGreaterThan(0);
      expect(Number.isFinite(row.count)).toBe(true);
      expect(row.count).toBeGreaterThan(0);
    }

    // soma failsByReason == countsByStatus.failed (invariante do agregador)
    const sum = doc.failsByReason.reduce((a: number, r: { count: number }) => a + r.count, 0);
    expect(sum).toBe(doc.countsByStatus.failed);
  });
});
