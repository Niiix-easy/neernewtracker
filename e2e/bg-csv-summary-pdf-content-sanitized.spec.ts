/**
 * E2E — Resumo PDF: valida (1) filename sanitizado e ≤ 200 chars mesmo
 * com jobId/reasons agressivos e (2) o conteúdo do PDF contém o header
 * do relatório e as linhas de contagem por reason.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth?tab=signin`);
  await page.getByLabel(/e-?mail/i).fill(EMAIL!);
  await page.getByLabel(/senha/i).first().fill(PASS!);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin|dashboard|marketplaces)/i, { timeout: 15_000 });
}

async function extractPdfText(path: string): Promise<string> {
  const buf = await readFile(path);
  try {
    const mod = (await import("pdf-parse")) as unknown as {
      default: (b: Buffer) => Promise<{ text: string }>;
    };
    const { text } = await mod.default(buf);
    return text;
  } catch {
    const raw = buf.toString("latin1");
    const chunks: string[] = [];
    const re = /\(([^()\\]{0,200})\)\s*(?:Tj|TJ|')/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null) chunks.push(m[1]);
    return chunks.join(" ");
  }
}

test.describe("bg-csv — PDF: filename sanitizado + linhas de reason", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("filename limpo/truncado e conteúdo com header + rows por reason", async ({ page }) => {
    await loginAdmin(page);

    // jobId e reasons deliberadamente ruidosos
    const jobId = `e2e/pdf:job*name?<>|"\\${"z".repeat(80)}`;
    const reasons = ["timeout", "http_5xx", "template*bad?", "auth<denied>"];
    const from = "2025-03-01";
    const to = "2025-03-31";

    const url =
      `${BASE}/admin/audit-sensitive` +
      `?bgcsvjob=${encodeURIComponent(jobId)}` +
      `&bgcsvfrom=${from}&bgcsvto=${to}` +
      `&bgcsvreason=${encodeURIComponent(reasons.join(","))}` +
      `&bgcsvps=25`;
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 10_000,
    });

    const btn = page.locator('[data-testid="bg-csv-job-agg-export-summary-pdf"]');
    const [dl] = await Promise.all([page.waitForEvent("download"), btn.click()]);

    // (1) filename sanitizado
    const name = dl.suggestedFilename();
    expect(name, "sem chars reservados").not.toMatch(FORBIDDEN);
    expect(name.endsWith(".pdf")).toBe(true);
    expect(name.length).toBeLessThanOrEqual(200);

    const p = await dl.path();
    if (!p) throw new Error("download sem path");
    const buf = await readFile(p);
    expect(buf.slice(0, 4).toString()).toBe("%PDF");

    // (2) conteúdo: header do relatório e pelo menos uma linha por reason
    const text = (await extractPdfText(p)).toLowerCase();
    // Header genérico do relatório de resumo
    const hasHeader =
      text.includes("resumo") || text.includes("summary") || text.includes("reason");
    expect(hasHeader, "PDF deve conter o header do relatório").toBe(true);

    // Cada reason (sanitizado a minúsculas) aparece no PDF
    for (const r of reasons) {
      const needle = r.replace(/[^a-z0-9_-]/gi, "").toLowerCase();
      if (!needle) continue;
      expect(text, `PDF deve citar reason ${r}`).toContain(needle);
    }
  });
});
