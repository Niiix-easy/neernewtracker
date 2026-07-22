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

    // 3) conteúdo textual: header do relatório + jobId + intervalo
    const text = extractPdfText(buf);
    expect(text.toLowerCase()).toMatch(/resumo|aggregated|summary/);
    expect(text).toContain(jobId);
    expect(text).toContain(from);
    expect(text).toContain(to);

    // 4) linhas de contagem por reason: cada reason aparece com número ao lado
    // (o PDF usa autoTable — reason + count em cells adjacentes)
    for (const r of reasons) {
      const idx = text.indexOf(r);
      // se o reason foi aplicado como filtro, ele aparece pelo menos uma vez
      expect(idx, `reason "${r}" no PDF`).toBeGreaterThanOrEqual(0);
      // procura um inteiro em até 40 chars depois do label
      const window = text.slice(idx, idx + 40);
      expect(window, `contagem numérica próxima a "${r}"`).toMatch(/\d+/);
    }

    // 5) status keys obrigatórias no relatório
    for (const k of ["total", "failed", "sent"]) {
      expect(text.toLowerCase()).toContain(k);
    }
  });
});
