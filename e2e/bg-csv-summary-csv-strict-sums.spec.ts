/**
 * E2E — Resumo CSV: envelope (MIME/extensão/tamanho/magic) + validação estrita:
 *   • Ordem canônica dos metadados jobId → attemptedFrom → attemptedTo → ...
 *   • Header exato ["section","key","count"]
 *   • Status na ordem SUMMARY_REPORT.statusOrder
 *   • Soma de failsByReason == status.failed
 *   • Sem chaves duplicadas
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";
import { assertDownloadEnvelope } from "./support/download-envelope";
import { SUMMARY_REPORT } from "./support/summary-report-labels";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

function parseCsv(text: string): string[][] {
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

test.describe("bg-csv — CSV envelope + somas/ordem estritas", () => {
  test.skip(!MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1");

  test("MIME/tamanho + ordem canônica de metadados + soma por reason", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const jobId = `e2e-csv-strict-${Date.now()}`;
    const from = "2025-08-01";
    const to = "2025-08-31";
    const reasons = ["timeout", "network", "quota"];

    const url = new URL(`${BASE}/admin/audit-sensitive`);
    url.searchParams.set("bgcsvjob", jobId);
    url.searchParams.set("bgcsvps", "25");
    url.searchParams.set("bgcsvfrom", from);
    url.searchParams.set("bgcsvto", to);
    for (const r of reasons) url.searchParams.append("bgcsvreason", r);

    await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 15_000,
    });

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]').click(),
    ]);

    // 1) Envelope: MIME/extensão/tamanho/magic ANTES do parse
    const { buffer } = await assertDownloadEnvelope(dl, {
      kind: "csv",
      minBytes: 64,
      maxBytes: 5 * 1024 * 1024,
    });
    const raw = buffer.toString("utf8");

    // 2) BOM + linha de metadados na ordem canônica
    expect(raw.charCodeAt(0)).toBe(0xfeff);
    const meta = raw.replace(/^\uFEFF/, "").split("\n")[0];
    expect(meta.startsWith("# ")).toBe(true);

    // Ordem canônica: kind → jobId → attemptedFrom → attemptedTo → considered → total
    let cursor = 0;
    for (const key of SUMMARY_REPORT.csvMetadataKeys) {
      const at = meta.indexOf(key, cursor);
      expect(at, `metadata "${key}" na ordem canônica`).toBeGreaterThanOrEqual(0);
      cursor = at + key.length;
    }
    // jobId com o valor exato
    expect(meta).toContain(`jobId=${jobId}`);
    // Datas ISO-8601 com timezone
    expect(meta).toMatch(/attemptedFrom=\d{4}-\d{2}-\d{2}T[\d:.]+Z?/);
    expect(meta).toMatch(/attemptedTo=\d{4}-\d{2}-\d{2}T[\d:.]+Z?/);
    // consideredAttempts <= totalAttempts (invariante)
    const considered = Number(meta.match(/consideredAttempts=(\d+)/)?.[1] ?? "NaN");
    const total = Number(meta.match(/totalAttempts=(\d+)/)?.[1] ?? "NaN");
    expect(Number.isFinite(considered)).toBe(true);
    expect(Number.isFinite(total)).toBe(true);
    expect(considered).toBeLessThanOrEqual(total);

    // 3) Header CSV exato + data rows
    const rows = parseCsv(raw);
    const headerIdx = rows.findIndex((r) => r[0] === "section");
    expect(headerIdx, "header 'section,key,count' presente").toBeGreaterThanOrEqual(0);
    expect(rows[headerIdx]).toEqual([...SUMMARY_REPORT.csvHeader]);
    const dataRows = rows.slice(headerIdx + 1).filter((r) => r.length === 3 && r[0] !== "");

    // 4) Status na ORDEM canônica total→missing (não só presença)
    const statusRows = dataRows.filter((r) => r[0] === "status");
    const statusKeysInOrder = statusRows.map((r) => r[1]);
    expect(statusKeysInOrder, "status na ordem canônica").toEqual(
      [...SUMMARY_REPORT.statusOrder],
    );
    // Todas as contagens são inteiros não-negativos
    for (const r of statusRows) expect(r[2]).toMatch(/^\d+$/);

    // 5) Sem chaves duplicadas dentro de cada seção
    const dupCheck = (section: string) => {
      const keys = dataRows.filter((r) => r[0] === section).map((r) => r[1]);
      expect(new Set(keys).size, `section "${section}" sem duplicatas`).toBe(keys.length);
    };
    dupCheck("status");
    dupCheck("reason");

    // 6) Soma failsByReason == status.failed (invariante do agregador)
    const statusMap = Object.fromEntries(statusRows.map((r) => [r[1], Number(r[2])]));
    const reasonRows = dataRows.filter((r) => r[0] === "reason");
    if (statusMap.failed > 0) {
      expect(reasonRows.length).toBeGreaterThan(0);
      const sum = reasonRows.reduce((a, r) => a + Number(r[2]), 0);
      expect(sum, "Σ reason == status.failed").toBe(statusMap.failed);
    }

    // 7) status.total ≥ Σ (sent+failed+skipped+missing+running)
    const parts =
      statusMap.sent + statusMap.failed + statusMap.skipped +
      statusMap.missing + statusMap.running;
    expect(statusMap.total).toBeGreaterThanOrEqual(parts);
  });
});
