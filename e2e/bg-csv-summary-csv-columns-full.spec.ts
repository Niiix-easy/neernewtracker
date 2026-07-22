/**
 * E2E — valida exatamente as colunas do Resumo CSV, presença de failsByReason
 * e metadados (intervalo/jobId) — checando tipos e formatação.
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";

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

test.describe("bg-csv — Resumo CSV: colunas + failsByReason + metadados", () => {
  test.skip(!MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1");

  test("estrutura completa: header CSV, metadata, status, reason", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const jobId = `e2e-csv-cols-${Date.now()}`;
    const from = "2025-04-01";
    const to = "2025-04-30";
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

    const btn = page.locator('[data-testid="bg-csv-job-agg-export-summary-csv"]');
    const [dl] = await Promise.all([page.waitForEvent("download"), btn.click()]);
    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const raw = await readFile(p, "utf8");

    // 1) BOM UTF-8
    expect(raw.charCodeAt(0)).toBe(0xfeff);

    // 2) Metadata line — key=value pairs obrigatórios
    const meta = raw.replace(/^\uFEFF/, "").split("\n")[0];
    expect(meta.startsWith("# kind=aggregated_summary")).toBe(true);
    for (const key of [
      "jobId=",
      "attemptedFrom=",
      "attemptedTo=",
      "consideredAttempts=",
      "totalAttempts=",
    ]) {
      expect(meta, `metadata contém ${key}`).toContain(key);
    }
    expect(meta).toContain(`jobId=${jobId}`);
    // ISO-8601 nas datas
    expect(meta).toMatch(/attemptedFrom=\d{4}-\d{2}-\d{2}T[\d:.]+Z?/);
    expect(meta).toMatch(/attemptedTo=\d{4}-\d{2}-\d{2}T[\d:.]+Z?/);

    // 3) Header CSV exato
    const rows = parseCsv(raw);
    // pula linha de metadata (começa com "#")
    const idxHeader = rows.findIndex((r) => r[0] === "section");
    expect(idxHeader, "linha header 'section,key,count' presente").toBeGreaterThanOrEqual(0);
    expect(rows[idxHeader]).toEqual(["section", "key", "count"]);

    const dataRows = rows.slice(idxHeader + 1).filter((r) => r.length === 3 && r[0] !== "");

    // 4) Exatamente as 6 chaves de status
    const statusRows = dataRows.filter((r) => r[0] === "status");
    const statusKeys = statusRows.map((r) => r[1]).sort();
    expect(statusKeys).toEqual(
      ["failed", "missing", "running", "sent", "skipped", "total"],
    );
    for (const r of statusRows) {
      // contagem: inteiro não-negativo
      expect(r[2]).toMatch(/^\d+$/);
    }

    // 5) failsByReason: seção "reason" — chaves e counts numéricos
    const reasonRows = dataRows.filter((r) => r[0] === "reason");
    // pelo menos uma linha se o dataset possui falhas
    const failedCount = Number(statusRows.find((r) => r[1] === "failed")?.[2] ?? "0");
    if (failedCount > 0) {
      expect(reasonRows.length).toBeGreaterThan(0);
      let sum = 0;
      for (const r of reasonRows) {
        expect(r[1].length).toBeGreaterThan(0);
        expect(r[2]).toMatch(/^\d+$/);
        const n = Number(r[2]);
        expect(n).toBeGreaterThan(0);
        sum += n;
      }
      // invariante: soma == status.failed
      expect(sum).toBe(failedCount);
    }

    // 6) Somente sections conhecidas
    const sections = new Set(dataRows.map((r) => r[0]));
    for (const s of sections) {
      expect(["status", "reason"], `section desconhecida: ${s}`).toContain(s);
    }
  });
});
