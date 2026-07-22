/**
 * E2E — Validação cruzada: as contagens por reason no PDF baixado batem
 * exatamente com as do CSV e as do JSON para os MESMOS filtros/jobId.
 *
 * Também exercita:
 *   • `assertResponseEnvelope`: valida Content-Type/Content-Disposition
 *     no response Playwright ANTES de ler o corpo (por browser).
 *   • `assertEnvelopeWithArtifacts`: anexa arquivo + envelope.json com
 *     MD5/SHA-256 quando qualquer validação de envelope falha.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";
import { assertEnvelopeWithArtifacts, assertPdfContent } from "./support/download-envelope";
import { assertResponseEnvelope } from "./support/response-envelope";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

/** Reasons declarados como filtro na URL — usados na comparação cruzada. */
const REASONS = ["timeout", "network", "quota"] as const;

/**
 * Extrai o mapa `reason -> count` do texto do PDF. O gerador imprime
 * cada linha da seção Reason como `<reason> <numero>` (Tj sequenciais
 * viram tokens separados por espaço em `assertPdfContent`).
 */
function pdfReasonCounts(text: string, reasons: readonly string[]): Record<string, number> {
  const reasonSection = text.slice(text.indexOf("Reason"));
  const out: Record<string, number> = {};
  for (const r of reasons) {
    const idx = reasonSection.indexOf(r);
    if (idx < 0) continue;
    const tail = reasonSection.slice(idx, idx + 60);
    const m = tail.match(/(\d+)/);
    if (m) out[r] = Number(m[1]);
  }
  return out;
}

/** Extrai `reason -> count` das linhas `reason,<key>,<n>` do CSV. */
function csvReasonCounts(csv: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of csv.split("\n")) {
    if (!line.startsWith("reason,")) continue;
    const [, key, n] = line.split(",");
    if (key && n) out[key.trim()] = Number(n.trim());
  }
  return out;
}

test.describe("bg-csv — cross-format reason counts (PDF ≡ CSV ≡ JSON)", () => {
  test.skip(
    !MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1",
  );

  test("contagens por reason iguais nos 3 formatos + envelope no response", async ({
    page,
  }, testInfo) => {
    await loginAdminOrMock(page, BASE);

    const jobId = `e2e-cross-${Date.now()}`;
    const from = "2025-06-01";
    const to = "2025-06-30";
    const url = new URL(`${BASE}/admin/audit-sensitive`);
    url.searchParams.set("bgcsvjob", jobId);
    url.searchParams.set("bgcsvps", "25");
    url.searchParams.set("bgcsvfrom", from);
    url.searchParams.set("bgcsvto", to);
    for (const r of REASONS) url.searchParams.append("bgcsvreason", r);

    await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 15_000,
    });

    async function grab(kind: "pdf" | "csv" | "json") {
      // Captura o response quando existir (downloads via HTTP). Blob URLs
      // não geram response — nesse caso pulamos a validação de headers.
      const [response, dl] = await Promise.all([
        page
          .waitForResponse((r) => /summary/i.test(r.url()) && r.status() === 200, {
            timeout: 4_000,
          })
          .catch(() => null),
        page.waitForEvent("download"),
        page.locator(`[data-testid="bg-csv-job-agg-export-summary-${kind}"]`).click(),
      ]);
      if (response) await assertResponseEnvelope(response, kind);
      const min = kind === "pdf" ? 400 : 32;
      const { buffer } = await assertEnvelopeWithArtifacts(
        testInfo,
        dl,
        { kind, minBytes: min, maxBytes: 10 * 1024 * 1024 },
        response,
      );
      return buffer;
    }

    const pdfBuf = await grab("pdf");
    const csvBuf = await grab("csv");
    const jsonBuf = await grab("json");

    const pdfText = assertPdfContent(pdfBuf).text;
    const csvText = csvBuf.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    const jsonParsed = JSON.parse(jsonBuf.toString("utf8")) as {
      failsByReason?: Record<string, number>;
      countsByReason?: Record<string, number>;
    };

    const jsonCounts = jsonParsed.failsByReason ?? jsonParsed.countsByReason ?? {};
    const csvCounts = csvReasonCounts(csvText);
    const pdfCounts = pdfReasonCounts(pdfText, REASONS);

    // Invariante: para cada reason filtrado, os 3 formatos devem concordar.
    // Se algum formato não tem a chave, exigimos que os outros também não a
    // tenham (0 é aceitável apenas se os 3 concordarem em 0).
    for (const r of REASONS) {
      const j = jsonCounts[r] ?? 0;
      const c = csvCounts[r] ?? 0;
      const p = pdfCounts[r] ?? 0;
      expect(
        { format: "csv", reason: r, count: c },
        `csv=${c} deve bater com json=${j}`,
      ).toEqual({ format: "csv", reason: r, count: j });
      expect(
        { format: "pdf", reason: r, count: p },
        `pdf=${p} deve bater com json=${j}`,
      ).toEqual({ format: "pdf", reason: r, count: j });
    }

    // E o conjunto de chaves é o mesmo entre CSV e JSON (PDF pode omitir
    // reasons com count=0 dependendo do renderer, então checamos a
    // interseção mínima em vez de igualdade estrita).
    const jsonKeys = new Set(Object.keys(jsonCounts));
    const csvKeys = new Set(Object.keys(csvCounts));
    expect([...csvKeys].sort()).toEqual([...jsonKeys].sort());
  });
});
