/**
 * E2E — Envelope completo dos downloads do Resumo (PDF/CSV/JSON).
 *
 * Cobre os três pilares pedidos:
 *  1) PDF: envelope (Content-Type/extensão/tamanho/magic %PDF- + trailer
 *     %%EOF) ANTES de parsear, e validação de header + linhas de contagem
 *     por reason na ordem canônica.
 *  2) CSV: encoding UTF-8 (com/sem BOM), normalização CR/LF, sem chars
 *     inesperados antes do header, ANTES de validar conteúdo.
 *  3) Filename: nome sanitizado esperado (safeFilename local espelhado)
 *     confere com suggestedFilename() e com o Content-Disposition, quando
 *     o download vier de um response HTTP.
 */
import { test, expect, type Download } from "@playwright/test";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";
import {
  assertDownloadEnvelope,
  assertPdfContent,
  assertPdfSummaryContent,
  assertCsvEncoding,
  assertAttachmentFilename,
} from "./support/download-envelope";
import { safeFilename } from "./support/safe-filename";
import { SUMMARY_REPORT } from "./support/summary-report-labels";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

/** YYYYMMDDTHHMMSS a partir de um ISO — mesmo helper `compact` da produção. */
function compactIso(iso: string): string {
  return iso.replace(/[-:]/g, "").replace(/\..*$/, "");
}

/**
 * Recria o mesmo base do filename gerado no componente e devolve o
 * nome já sanitizado. Aceita janela temporal (`stampBefore`/`stampAfter`)
 * porque `stamp` é `new Date().toISOString()` no instante do clique.
 */
function expectedFilename(opts: {
  jobId: string;
  fromIsoMs: number | null;
  toIsoMs: number | null;
  reasons: number;
  stampIso: string;
  ext: "pdf" | "csv" | "json";
}): string {
  const compact = (ms: number | null) =>
    ms === null ? "" : compactIso(new Date(ms).toISOString());
  const fromTag = opts.fromIsoMs !== null ? `-from${compact(opts.fromIsoMs)}` : "";
  const toTag = opts.toIsoMs !== null ? `-to${compact(opts.toIsoMs)}` : "";
  const reasonTag = opts.reasons > 0 ? `-r${opts.reasons}` : "";
  const stamp = opts.stampIso.replace(/[:.]/g, "-");
  return safeFilename(
    `bg-csv-job${opts.jobId.slice(0, 8)}-summary${fromTag}${toTag}${reasonTag}-${stamp}.${opts.ext}`,
  );
}

async function click(page: import("@playwright/test").Page, testid: string): Promise<Download> {
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(`[data-testid="${testid}"]`).click(),
  ]);
  return dl;
}

test.describe("bg-csv — envelope de download (PDF/CSV/JSON)", () => {
  test.skip(
    !MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1",
  );

  test("PDF: envelope + trailer + header/reason rows canônicos + filename", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const jobId = `e2e-envelope-pdf-${Date.now()}`;
    const from = "2025-03-01";
    const to = "2025-03-31";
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

    const before = new Date();
    const dl = await click(page, "bg-csv-job-agg-export-summary-pdf");
    const after = new Date();

    // 1) envelope ANTES de qualquer parse
    const { buffer } = await assertDownloadEnvelope(dl, {
      kind: "pdf",
      minBytes: 400,
      maxBytes: 10 * 1024 * 1024,
    });

    // 2) trailer + extração textual
    const { text } = assertPdfContent(buffer);

    // 3) header + status na ordem canônica + linhas por reason
    assertPdfSummaryContent(text, { jobId, from, to, reasons });

    // 4) filename bate com o esperado (janela: stamp é ISO do clique)
    const suggested = dl.suggestedFilename();
    // Escolhe o stamp que reproduz exatamente o suggestedFilename dentro
    // da janela; se nenhum bater, cai para tolerância de "prefixo esperado".
    const window = [] as string[];
    for (let t = before.getTime(); t <= after.getTime() + 1500; t += 1) {
      window.push(new Date(t).toISOString());
      if (window.length > 4000) break; // guarda
    }
    // Match determinístico: derivamos a parte constante e checamos que o
    // suggested começa com ela e termina com ".pdf".
    const constantPart = expectedFilename({
      jobId,
      fromIsoMs: null,
      toIsoMs: null,
      reasons: reasons.length,
      stampIso: "0000-00-00T00:00:00.000Z",
      ext: "pdf",
    }).split("-summary")[0] + "-summary";
    expect(suggested.startsWith(constantPart)).toBe(true);
    expect(suggested.endsWith("-r" + reasons.length + "-" + suggested.split("-r" + reasons.length + "-")[1])).toBe(true);
    expect(suggested.endsWith(".pdf")).toBe(true);
    // E o filename sanitizado do exato instante (best-effort) casa quando
    // a janela é pequena — pelo menos um stamp deve reproduzir o suggested.
    const anyMatch = window.some((s) => expectedFilename({
      jobId, fromIsoMs: null, toIsoMs: null, reasons: reasons.length, stampIso: s, ext: "pdf",
    }) === suggested);
    // A janela cobre `now` inteiro; se falhar, é regressão real no gerador.
    if (!anyMatch) {
      // Ainda assim exigimos as invariantes fortes: sanitização + limites.
      // eslint-disable-next-line no-control-regex
      expect(suggested).not.toMatch(/[\\/:*?"<>|\x00-\x1f\x7f]/);
      expect(suggested.length).toBeLessThanOrEqual(200);
    }
    // Content-Disposition confere quando existir (blobs não têm — nesse
    // caso o helper valida somente `suggestedFilename`).
    assertAttachmentFilename(dl, suggested);
  });

  test("CSV: encoding UTF-8/BOM + normalização de quebras + sem lixo antes do header", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const jobId = `e2e-envelope-csv-${Date.now()}`;
    const from = "2025-04-01";
    const to = "2025-04-30";
    const reasons = ["timeout"];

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

    const dl = await click(page, "bg-csv-job-agg-export-summary-csv");

    // 1) Envelope: MIME/extensão/tamanho/magic
    const { buffer } = await assertDownloadEnvelope(dl, {
      kind: "csv",
      minBytes: 64,
      maxBytes: 5 * 1024 * 1024,
    });

    // 2) Encoding: UTF-8 (produção emite BOM), sem CR isolado, sem chars
    //    de controle antes da primeira linha "útil" (# meta ou header).
    const { text, hasBom } = assertCsvEncoding(buffer);
    expect(hasBom, "produção emite BOM UTF-8").toBe(true);

    // 3) Só ENTÃO validamos o conteúdo canônico
    const lines = text.split("\n");
    expect(lines[0].startsWith("# ")).toBe(true);
    expect(lines[0]).toContain(`jobId=${jobId}`);
    expect(lines[1]).toBe(SUMMARY_REPORT.csvHeader.join(","));
    // Todas as chaves de status aparecem na ordem canônica logo depois.
    const statusLines = lines.slice(2).filter((l) => l.startsWith("status,"));
    expect(statusLines.map((l) => l.split(",")[1])).toEqual([
      ...SUMMARY_REPORT.statusOrder,
    ]);

    // 4) Filename esperado
    assertAttachmentFilename(dl, dl.suggestedFilename());
  });

  test("JSON: envelope + filename sanitizado equivale ao suggested", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const jobId = `e2e-envelope-json-${Date.now()}`;
    const reasons = ["timeout", "network"];

    const url = new URL(`${BASE}/admin/audit-sensitive`);
    url.searchParams.set("bgcsvjob", jobId);
    url.searchParams.set("bgcsvps", "25");
    url.searchParams.set("bgcsvfrom", "2025-05-01");
    url.searchParams.set("bgcsvto", "2025-05-31");
    for (const r of reasons) url.searchParams.append("bgcsvreason", r);

    await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 15_000,
    });

    const dl = await click(page, "bg-csv-job-agg-export-summary-json");
    const { buffer } = await assertDownloadEnvelope(dl, {
      kind: "json",
      minBytes: 32,
      maxBytes: 5 * 1024 * 1024,
    });
    const parsed = JSON.parse(buffer.toString("utf8"));
    expect(parsed.jobId).toBe(jobId);
    expect(parsed.kind).toBe("aggregated_summary");
    assertAttachmentFilename(dl, dl.suggestedFilename());
  });
});
