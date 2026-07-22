/**
 * E2E — Resumo PDF: dispara download e valida que o PDF contém o
 * intervalo (from/to) e os filtros de reason aplicados no drawer.
 *
 * Parse mínimo de PDF: os TJ/Tj strings ficam legíveis no fluxo bruto
 * quando o PDF não usa compressão de streams. Usamos `pdf-parse` se
 * estiver disponível — caso contrário caímos no scan textual do buffer.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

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

async function extractPdfText(path: string): Promise<string> {
  const buf = await readFile(path);
  try {
    const mod = (await import("pdf-parse")) as unknown as {
      default: (b: Buffer) => Promise<{ text: string }>;
    };
    const { text } = await mod.default(buf);
    return text;
  } catch {
    // Fallback: extrai strings entre parênteses dos operadores Tj/TJ.
    const raw = buf.toString("latin1");
    const chunks: string[] = [];
    const re = /\(([^()\\]{0,200})\)\s*(?:Tj|TJ|')/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null) chunks.push(m[1]);
    return chunks.join(" ");
  }
}

test.describe("bg-csv — Resumo PDF: intervalo + reason no conteúdo", () => {
  test.skip(!EMAIL || !PASS, "TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD ausentes");

  test("gera PDF e valida from/to e reason ativos", async ({ page }) => {
    await loginAdmin(page);

    const jobId = `e2e-pdf-content-${Date.now()}`;
    const from = "2025-04-01";
    const to = "2025-04-30";
    const reason = "timeout";

    await page.goto(
      `${BASE}/admin/audit-sensitive` +
        `?bgcsvjob=${encodeURIComponent(jobId)}` +
        `&bgcsvps=25&bgcsvreason=${encodeURIComponent(reason)}` +
        `&bgcsvfrom=${from}&bgcsvto=${to}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-testid="bg-csv-job-agg-from"]')).toHaveValue(from);
    await expect(page.locator('[data-testid="bg-csv-job-agg-to"]')).toHaveValue(to);

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-testid="bg-csv-job-agg-export-summary-pdf"]').click(),
    ]);
    expect(dl.suggestedFilename()).toMatch(/\.pdf$/i);
    const p = await dl.path();
    if (!p) throw new Error("download sem path");

    const buf = await readFile(p);
    expect(buf.slice(0, 4).toString()).toBe("%PDF");
    expect(buf.byteLength).toBeGreaterThan(500);

    const text = await extractPdfText(p);
    // Aceita ambas as representações comuns do intervalo.
    const hasFrom = text.includes(from) || text.includes("01/04/2025");
    const hasTo = text.includes(to) || text.includes("30/04/2025");
    expect(hasFrom, `PDF deve citar from (${from})`).toBe(true);
    expect(hasTo, `PDF deve citar to (${to})`).toBe(true);
    expect(text.toLowerCase()).toContain(reason);
    expect(text).toContain(jobId);

    // URL permanece com os filtros aplicados após export.
    const after = new URL(page.url());
    expect(after.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(after.searchParams.get("bgcsvreason")).toBe(reason);
    expect(after.searchParams.get("bgcsvfrom")).toBe(from);
    expect(after.searchParams.get("bgcsvto")).toBe(to);
  });
});
