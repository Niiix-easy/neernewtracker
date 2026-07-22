/**
 * E2E — Comparação cruzada PDF ≡ CSV ≡ JSON com múltiplas combinações de
 * filtros. Cada combo:
 *   1) Valida schema JSON (`assertSummaryJsonShape`).
 *   2) Valida estrutura de chaves CSV/JSON (sem duplicatas, ordenação,
 *      subset esperado) via `assertKeyStructure`.
 *   3) Calcula `buildReasonDiff` com tolerância configurável por reason.
 *   4) Publica checksums + snapshot completo dos filtros no artifact.
 *   5) Em divergência FORA da tolerância: falha e anexa JSON + HTML com
 *      tabela por reason e links para os artefatos baixados.
 *
 * Debug: `E2E_ENVELOPE_DEBUG=1` salva headers crus + primeiros bytes.
 * Replay offline: `bun scripts/replay-cross-format-diff.ts --dir <test-results>`.
 */
import { test, expect, type Download } from "@playwright/test";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";
import { assertEnvelopeWithArtifacts, assertPdfContent } from "./support/download-envelope";
import { assertResponseEnvelope } from "./support/response-envelope";
import { assertSummaryJsonShape } from "./support/json-schema";
import {
  buildReasonDiff,
  attachReasonDiff,
  type ReasonCounts,
  type FilterSnapshot,
  type ToleranceConfig,
} from "./support/reason-diff";
import { makeChecksumRecorder, attachChecksumReport } from "./support/checksum-report";
import {
  assertKeyStructure,
  parseCsvReasonEntries,
  parseJsonReasonEntries,
} from "./support/structure-validation";
import { loadDiffConfig, expectedKeysFor, type DiffConfigFile } from "./support/diff-config";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

interface FilterCombo {
  label: string;
  from: string;
  to: string;
  reasons: string[];
  pageSize: 25 | 50 | 100;
  /** Override opcional — se ausente, usa config versionada. */
  toleranceOverride?: ToleranceConfig;
}

/**
 * Combos parametrizados. Tolerâncias e chaves esperadas vêm do arquivo
 * versionado `e2e/config/cross-format-diff.config.json` (por combo),
 * garantindo que o diff seja auditável e reproduzível.
 */
const COMBOS: FilterCombo[] = [
  {
    label: "single-reason-25-strict",
    from: "2025-01-01",
    to: "2025-01-31",
    reasons: ["timeout"],
    pageSize: 25,
  },
  {
    label: "multi-reason-50-absolute",
    from: "2025-03-01",
    to: "2025-03-31",
    reasons: ["timeout", "network", "quota"],
    pageSize: 50,
    toleranceOverride: { mode: "absolute", defaultTolerance: 1, perReason: { quota: 0 } },
  },
  {
    label: "wide-range-100-relative",
    from: "2025-01-01",
    to: "2025-06-30",
    reasons: ["network", "auth"],
    pageSize: 100,
    toleranceOverride: { mode: "relative", defaultTolerance: 0.05 },
  },
];
    label: "multi-reason-50-absolute",
    from: "2025-03-01",
    to: "2025-03-31",
    reasons: ["timeout", "network", "quota"],
    pageSize: 50,
    tolerance: { mode: "absolute", defaultTolerance: 1, perReason: { quota: 0 } },
  },
  {
    label: "wide-range-100-relative",
    from: "2025-01-01",
    to: "2025-06-30",
    reasons: ["network", "auth"],
    pageSize: 100,
    tolerance: { mode: "relative", defaultTolerance: 0.05 },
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

function buildUrl(combo: FilterCombo, jobId: string): { url: URL; params: Record<string, string | string[]> } {
  const url = new URL(`${BASE}/admin/audit-sensitive`);
  const params: Record<string, string | string[]> = {
    bgcsvjob: jobId,
    bgcsvps: String(combo.pageSize),
    bgcsvfrom: combo.from,
    bgcsvto: combo.to,
    bgcsvreason: [...combo.reasons],
  };
  url.searchParams.set("bgcsvjob", jobId);
  url.searchParams.set("bgcsvps", String(combo.pageSize));
  url.searchParams.set("bgcsvfrom", combo.from);
  url.searchParams.set("bgcsvto", combo.to);
  for (const r of combo.reasons) url.searchParams.append("bgcsvreason", r);
  return { url, params };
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
      const { url, params } = buildUrl(combo, jobId);
      await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
      await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
        timeout: 15_000,
      });

      const recorder = makeChecksumRecorder();
      const artifactPaths: Record<"pdf" | "csv" | "json", string | undefined> = {
        pdf: undefined,
        csv: undefined,
        json: undefined,
      };

      async function grab(
        kind: "pdf" | "csv" | "json",
      ): Promise<{ buffer: Buffer; dl: Download }> {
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
        const { buffer, name, path } = await assertEnvelopeWithArtifacts(
          testInfo,
          dl,
          { kind, minBytes: min, maxBytes: 10 * 1024 * 1024 },
          response,
        );
        recorder.record(kind, name, buffer);
        artifactPaths[kind] = path;
        return { buffer, dl };
      }

      const { buffer: pdfBuf } = await grab("pdf");
      const { buffer: csvBuf } = await grab("csv");
      const { buffer: jsonBuf } = await grab("json");

      // Sempre publica checksums (auditoria/reprodução).
      await attachChecksumReport(testInfo, recorder.entries());

      // 1) Schema formal do JSON.
      const jsonText = jsonBuf.toString("utf8");
      const jsonRaw: unknown = JSON.parse(jsonText);
      assertSummaryJsonShape(jsonRaw);
      const jsonParsed = jsonRaw as {
        failsByReason?: ReasonCounts;
        countsByReason?: ReasonCounts;
      };
      const jsonCounts = jsonParsed.failsByReason ?? jsonParsed.countsByReason ?? {};

      // 2) Estrutura CSV (sem duplicatas + subset esperado + ordem alfabética).
      const csvText = csvBuf.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
      const { entries: csvEntries, duplicates: csvDup } = parseCsvReasonEntries(csvText);
      const csvKeys = csvEntries.map((e) => e.reason);
      assertKeyStructure("CSV.failsByReason", csvKeys, csvDup, {
        expectedKeys: combo.reasons,
        exact: false,
        ordering: "alphabetical",
      });
      // 2b) Estrutura JSON (sem chaves duplicadas + subset esperado).
      const { keys: jsonKeys, duplicates: jsonDup } = parseJsonReasonEntries(jsonText, "auto");
      assertKeyStructure("JSON.failsByReason", jsonKeys, jsonDup, {
        expectedKeys: combo.reasons,
        exact: false,
        ordering: "alphabetical",
      });

      const csvCounts = Object.fromEntries(csvEntries.map((e) => [e.reason, e.count]));
      const pdfText = assertPdfContent(pdfBuf).text;
      const pdfCounts = pdfReasonCounts(pdfText, combo.reasons);

      // 3) Diff com tolerância configurável.
      const diff = buildReasonDiff({
        pdf: pdfCounts,
        csv: csvCounts,
        json: jsonCounts,
        tolerance: combo.tolerance,
      });

      // 4) Snapshot completo dos parâmetros usados na UI.
      const filtersSnapshot: FilterSnapshot = {
        jobId,
        from: combo.from,
        to: combo.to,
        reasons: [...combo.reasons],
        pageSize: combo.pageSize,
        url: url.toString(),
        queryParams: params,
        extra: {
          combo: combo.label,
          comparisonMode: combo.tolerance.mode ?? "strict",
          toleranceConfig: combo.tolerance,
          browser: testInfo.project.name,
        },
      };

      // Sempre anexa o diff (mesmo em sucesso) para trilha de auditoria
      // — o HTML mostra explicitamente "OK" ou "DIVERGENTE".
      const checksumMap: Record<string, { md5?: string | null; sha256?: string | null; filename?: string }> = {};
      for (const e of recorder.entries()) {
        checksumMap[e.kind] = { md5: e.md5, sha256: e.sha256, filename: e.filename };
      }
      await attachReasonDiff(testInfo, {
        diff,
        filters: filtersSnapshot,
        checksums: checksumMap,
        slug: combo.label,
        artifactLinks: artifactPaths,
      });

      expect(diff.hasDivergence, diff.summary).toBe(false);
    });
  }
});
