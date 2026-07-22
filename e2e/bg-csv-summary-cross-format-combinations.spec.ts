/**
 * E2E — Comparação cruzada PDF ≡ CSV ≡ JSON com múltiplas combinações
 * de filtros vindas da UI. Cada matriz garante que os 3 formatos são
 * gerados com EXATAMENTE os mesmos parâmetros (jobId, intervalo, reasons,
 * page size) e que as contagens por reason concordam.
 *
 * Também exercita:
 *   • `assertSummaryJsonShape` — schema formal antes de comparar.
 *   • `buildReasonDiff` + `attachReasonDiff` — diff JSON como artefato
 *     quando houver divergência.
 *   • `makeChecksumRecorder` + `attachChecksumReport` — publica checksums
 *     no relatório Playwright para auditoria/reprodução.
 *   • `E2E_ENVELOPE_DEBUG=1` — dispara snapshot cru de headers + primeiros
 *     bytes via `assertEnvelopeWithArtifacts` quando o envelope falha.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";
import { assertEnvelopeWithArtifacts, assertPdfContent } from "./support/download-envelope";
import { assertResponseEnvelope } from "./support/response-envelope";
import { assertSummaryJsonShape } from "./support/json-schema";
import { buildReasonDiff, attachReasonDiff, type ReasonCounts } from "./support/reason-diff";
import { makeChecksumRecorder, attachChecksumReport } from "./support/checksum-report";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

interface FilterCombo {
  label: string;
  from: string;
  to: string;
  reasons: string[];
  pageSize: 25 | 50 | 100;
}

/** Matriz coberta: intervalos, sets de reason e page sizes distintos. */
const COMBOS: FilterCombo[] = [
  {
    label: "single-reason-25",
    from: "2025-01-01",
    to: "2025-01-31",
    reasons: ["timeout"],
    pageSize: 25,
  },
  {
    label: "multi-reason-50",
    from: "2025-03-01",
    to: "2025-03-31",
    reasons: ["timeout", "network", "quota"],
    pageSize: 50,
  },
  {
    label: "wide-range-100",
    from: "2025-01-01",
    to: "2025-06-30",
    reasons: ["network", "auth"],
    pageSize: 100,
  },
];

function pdfReasonCounts(text: string, reasons: readonly string[]): ReasonCounts {
  const section = text.slice(text.indexOf("Reason"));
  const out: ReasonCounts = {};
  for (const r of reasons) {
    const idx = section.indexOf(r);
    if (idx < 0) continue;
    const m = section.slice(idx, idx + 60).match(/(\d+)/);
    if (m) out[r] = Number(m[1]);
  }
  return out;
}

function csvReasonCounts(csv: string): ReasonCounts {
  const out: ReasonCounts = {};
  for (const line of csv.split("\n")) {
    if (!line.startsWith("reason,")) continue;
    const [, key, n] = line.split(",");
    if (key && n) out[key.trim()] = Number(n.trim());
  }
  return out;
}

test.describe("bg-csv — cross-format combinations (PDF ≡ CSV ≡ JSON)", () => {
  test.skip(
    !MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1",
  );

  for (const combo of COMBOS) {
    test(`combo ${combo.label} — contagens concordam nos 3 formatos`, async ({
      page,
    }, testInfo) => {
      await loginAdminOrMock(page, BASE);

      const jobId = `e2e-combo-${combo.label}-${Date.now()}`;
      const url = new URL(`${BASE}/admin/audit-sensitive`);
      url.searchParams.set("bgcsvjob", jobId);
      url.searchParams.set("bgcsvps", String(combo.pageSize));
      url.searchParams.set("bgcsvfrom", combo.from);
      url.searchParams.set("bgcsvto", combo.to);
      for (const r of combo.reasons) url.searchParams.append("bgcsvreason", r);

      await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
      await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
        timeout: 15_000,
      });

      const recorder = makeChecksumRecorder();

      async function grab(kind: "pdf" | "csv" | "json"): Promise<Buffer> {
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
        const { buffer, name } = await assertEnvelopeWithArtifacts(
          testInfo,
          dl,
          { kind, minBytes: min, maxBytes: 10 * 1024 * 1024 },
          response,
        );
        recorder.record(kind, name, buffer);
        return buffer;
      }

      const pdfBuf = await grab("pdf");
      const csvBuf = await grab("csv");
      const jsonBuf = await grab("json");

      // Publica checksums no relatório Playwright — sempre, mesmo em sucesso.
      await attachChecksumReport(testInfo, recorder.entries());

      // Schema formal ANTES de comparar contagens.
      const jsonRaw: unknown = JSON.parse(jsonBuf.toString("utf8"));
      assertSummaryJsonShape(jsonRaw);
      const jsonParsed = jsonRaw as {
        failsByReason?: ReasonCounts;
        countsByReason?: ReasonCounts;
      };

      const jsonCounts = jsonParsed.failsByReason ?? jsonParsed.countsByReason ?? {};
      const csvCounts = csvReasonCounts(
        csvBuf.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"),
      );
      const pdfText = assertPdfContent(pdfBuf).text;
      const pdfCounts = pdfReasonCounts(pdfText, combo.reasons);

      const diff = buildReasonDiff({ pdf: pdfCounts, csv: csvCounts, json: jsonCounts });

      if (diff.hasDivergence) {
        // Anexa relatório rico ANTES de falhar — inclui filtros e checksums.
        const checksumMap: Record<
          string,
          { md5?: string | null; sha256?: string | null }
        > = {};
        for (const e of recorder.entries()) {
          checksumMap[e.kind] = { md5: e.md5, sha256: e.sha256 };
        }
        await attachReasonDiff(testInfo, {
          diff,
          filters: { jobId, ...combo },
          checksums: checksumMap,
          slug: combo.label,
        });
      }

      expect(diff.hasDivergence, diff.summary).toBe(false);
    });
  }
});
