/**
 * E2E — Resumo PDF: valida filename sanitizado + header + linhas de contagem
 * por reason no conteúdo textual do PDF.
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;

/** Extrai fragmentos de texto legível de um PDF (streams descomprimidos + `(text) Tj`). */
function extractPdfText(buf: Buffer): string {
  const s = buf.toString("latin1");
  const chunks: string[] = [];
  const re = /\(((?:\\.|[^()\\])*)\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) chunks.push(m[1].replace(/\\(.)/g, "$1"));
  return chunks.join(" ");
}

test.describe("bg-csv — Resumo PDF: header + reason rows + filename", () => {
  test.skip(!MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1");

  test("PDF válido com header, contagens por reason e filename limpo", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const jobId = `e2e-pdf-content-${Date.now()}`;
    const from = "2025-02-01";
    const to = "2025-02-28";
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

    const btn = page.locator('[data-testid="bg-csv-job-agg-export-summary-pdf"]');
    const [dl] = await Promise.all([page.waitForEvent("download"), btn.click()]);

    // 1) filename sanitizado
    const name = dl.suggestedFilename();
    expect(name).not.toMatch(FORBIDDEN);
    expect(name.endsWith(".pdf")).toBe(true);
    expect(name.length).toBeLessThanOrEqual(200);
    expect(name).toContain(`job${jobId.slice(0, 8)}`);
    expect(name).toMatch(/-r\d+/);

    // 2) magic bytes + parseabilidade
    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const buf = await readFile(p);
    expect(buf.slice(0, 5).toString("latin1")).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(400);

    // 3) conteúdo textual: header EXATO + jobId + intervalo
    const text = extractPdfText(buf);
    const { SUMMARY_REPORT } = await import("./support/summary-report-labels");
    expect(text, "título exato do relatório").toContain(SUMMARY_REPORT.headerTitle);
    expect(text).toContain(jobId);
    expect(text).toContain(from);
    expect(text).toContain(to);

    // 4) seções aparecem NA ORDEM: "Status" antes de "Reason"
    const idxStatus = text.indexOf(SUMMARY_REPORT.statusSectionLabel);
    const idxReason = text.indexOf(SUMMARY_REPORT.reasonSectionLabel);
    expect(idxStatus, 'seção "Status" presente').toBeGreaterThanOrEqual(0);
    expect(idxReason, 'seção "Reason" presente').toBeGreaterThanOrEqual(0);
    expect(idxStatus, '"Status" antes de "Reason"').toBeLessThan(idxReason);

    // 5) linhas de status: ordem canônica total→missing dentro da seção Status
    const statusBlock = text.slice(idxStatus, idxReason);
    let cursor = 0;
    for (const key of SUMMARY_REPORT.statusOrder) {
      const at = statusBlock.indexOf(key, cursor);
      expect(at, `status "${key}" em ordem canônica`).toBeGreaterThanOrEqual(0);
      // contagem numérica adjacente
      expect(statusBlock.slice(at, at + 40)).toMatch(/\d+/);
      cursor = at + key.length;
    }

    // 6) linhas de reason: cada reason filtrado aparece com contagem numérica
    // (o PDF usa autoTable — reason + count em cells adjacentes)
    const reasonBlock = text.slice(idxReason);
    for (const r of reasons) {
      const idx = reasonBlock.indexOf(r);
      expect(idx, `reason "${r}" na seção Reason`).toBeGreaterThanOrEqual(0);
      expect(reasonBlock.slice(idx, idx + 40)).toMatch(/\d+/);
    }
  });
});
