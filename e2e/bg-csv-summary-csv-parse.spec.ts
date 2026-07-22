/**
 * E2E — baixa Resumo CSV, faz parse e valida:
 *  • Metadados do header (kind, jobId, attemptedFrom/To)
 *  • Todas as 6 linhas `status,*,<n>`
 *  • Agregações `reason,*,<n>` quando o dataset tem falhas
 *  • Filename sanitizado / ≤ 200 chars / extensão `.csv`
 *
 * Roda tanto em modo real (TEST_ADMIN_EMAIL/PASSWORD) quanto em
 * `E2E_MOCK_AUTH=1` (sessão stub, cobertura reduzida à camada client).
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;

/** Parser CSV mínimo (respeita aspas e escape `""`). */
function parseCsv(text: string): string[][] {
  // remove UTF-8 BOM
  const src = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQ = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQ) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') inQ = false;
      else cell += c;
    } else {
      if (c === '"') inQ = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else if (c === "\r") { /* skip */ }
      else cell += c;
    }
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

test.describe("bg-csv — Resumo CSV: parse + agregações + filename", () => {
  test.skip(!MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1");

  test("download parseável com metadados, status e reason", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const jobId = `e2e-csv-parse-${Date.now()}`;
    const from = "2025-06-01";
    const to = "2025-06-30";
    const reason = "timeout";

    await page.goto(
      `${BASE}/admin/audit-sensitive` +
        `?bgcsvjob=${encodeURIComponent(jobId)}` +
        `&bgcsvps=25&bgcsvreason=${encodeURIComponent(reason)}` +
        `&bgcsvfrom=${from}&bgcsvto=${to}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 15_000,
    });

    const btn = page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]');
    const [dl] = await Promise.all([page.waitForEvent("download"), btn.click()]);

    // 1) filename sanitizado
    const name = dl.suggestedFilename();
    expect(name, "sem chars reservados").not.toMatch(FORBIDDEN);
    expect(name.endsWith(".csv")).toBe(true);
    expect(name.length).toBeLessThanOrEqual(200);
    expect(name.startsWith(`bg-csv-job${jobId.slice(0, 8)}`)).toBe(true);
    expect(name).toContain("-r1"); // reason tag

    // 2) conteúdo parseável
    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const raw = await readFile(p, "utf8");

    // Header BOM + metadata line + header CSV
    expect(raw.startsWith("\uFEFF# kind=aggregated_summary")).toBe(true);
    const firstLine = raw.split("\n")[0];
    expect(firstLine).toContain(`jobId=${jobId}`);
    expect(firstLine).toMatch(/attemptedFrom=\d{4}-\d{2}-\d{2}T/);
    expect(firstLine).toMatch(/attemptedTo=\d{4}-\d{2}-\d{2}T/);
    expect(firstLine).toContain("consideredAttempts=");
    expect(firstLine).toContain("totalAttempts=");

    // 3) linhas parseadas: pula metadata + header
    const rows = parseCsv(raw);
    const dataRows = rows.filter((r) => r.length === 3 && !r[0].startsWith("#") && r[0] !== "section");
    expect(dataRows.length).toBeGreaterThanOrEqual(6);

    // 4) todas as 6 chaves de status presentes com contagem numérica
    const statusRows = dataRows.filter((r) => r[0] === "status");
    const keys = new Set(statusRows.map((r) => r[1]));
    for (const k of ["total", "running", "sent", "skipped", "failed", "missing"]) {
      expect(keys.has(k), `linha status,${k} obrigatória`).toBe(true);
    }
    for (const r of statusRows) {
      expect(Number.isFinite(Number(r[2])), `count numérico em ${r.join(",")}`).toBe(true);
    }

    // 5) agregações por reason: se houver falhas, cada linha bate com um count numérico
    const reasonRows = dataRows.filter((r) => r[0] === "reason");
    for (const r of reasonRows) {
      expect(r[1].length).toBeGreaterThan(0);
      expect(Number.isFinite(Number(r[2]))).toBe(true);
      expect(Number(r[2])).toBeGreaterThan(0);
    }

    // 6) URL preserva jobId + reason + intervalo após export
    const after = new URL(page.url());
    expect(after.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(after.searchParams.get("bgcsvreason")).toBe(reason);
    expect(after.searchParams.get("bgcsvfrom")).toBe(from);
    expect(after.searchParams.get("bgcsvto")).toBe(to);
  });
});
