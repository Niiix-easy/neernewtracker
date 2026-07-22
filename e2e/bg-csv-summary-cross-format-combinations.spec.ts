/**
 * E2E — Comparação cruzada PDF ≡ CSV ≡ JSON com múltiplas combinações de
 * filtros. Regras de tolerância e chaves esperadas vêm de config versionada
 * `e2e/config/cross-format-diff.config.json` (override via `E2E_DIFF_CONFIG`).
 *
 * Cada combo:
 *   1) Valida schema JSON (`assertSummaryJsonShape`).
 *   2) Valida estrutura CSV/JSON (sem duplicatas, ordenação, subset esperado).
 *   3) `buildReasonDiff` com tolerância por reason vinda do config/override.
 *   4) Publica checksums + snapshot completo dos filtros.
 *   5) Falha se houver divergência FORA da tolerância; anexa JSON+HTML.
 *
 * Debug:   `E2E_ENVELOPE_DEBUG=1` (headers crus + primeiros bytes).
 * Replay:  `bun scripts/replay-cross-format-diff.ts --dir <test-results>`.
 * Index:   `bun scripts/aggregate-diff-index.ts --dir <run-dir>`.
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
  /** Override opcional — se ausente, usa `cfg.tolerance` do arquivo. */
  toleranceOverride?: ToleranceConfig;
}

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

function buildUrl(combo: FilterCombo, jobId: string): {
  url: URL;
  params: Record<string, string | string[]>;
} {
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

// Config versionada carregada uma vez por processo — falha cedo se malformada.
let CFG: DiffConfigFile;
test.beforeAll(async () => {
  CFG = await loadDiffConfig();
});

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

      await attachChecksumReport(testInfo, recorder.entries());

      // (1) Schema formal do JSON.
      const jsonText = jsonBuf.toString("utf8");
      const jsonRaw: unknown = JSON.parse(jsonText);
      assertSummaryJsonShape(jsonRaw);
      const jsonParsed = jsonRaw as {
        failsByReason?: ReasonCounts;
        countsByReason?: ReasonCounts;
      };
      const jsonCounts = jsonParsed.failsByReason ?? jsonParsed.countsByReason ?? {};

      // Chaves esperadas vindas do config (por combo, com fallback default).
      const expectedKeys = expectedKeysFor(CFG, combo.label);

      // (2) Estrutura CSV/JSON conforme regras do config versionado.
      const csvText = csvBuf.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
      const { entries: csvEntries, duplicates: csvDup } = parseCsvReasonEntries(csvText);
      assertKeyStructure(
        "CSV.failsByReason",
        csvEntries.map((e) => e.reason),
        csvDup,
        { expectedKeys, exact: CFG.structure.exact, ordering: CFG.structure.ordering },
      );
      const { keys: jsonKeys, duplicates: jsonDup } = parseJsonReasonEntries(jsonText, "auto");
      assertKeyStructure("JSON.failsByReason", jsonKeys, jsonDup, {
        expectedKeys,
        exact: CFG.structure.exact,
        ordering: CFG.structure.ordering,
      });

      const csvCounts = Object.fromEntries(csvEntries.map((e) => [e.reason, e.count]));
      const pdfText = assertPdfContent(pdfBuf).text;
      const pdfCounts = pdfReasonCounts(pdfText, combo.reasons);

      // (3) Diff — override do combo tem prioridade sobre config.
      const tolerance = combo.toleranceOverride ?? CFG.tolerance;
      const diff = buildReasonDiff({
        pdf: pdfCounts,
        csv: csvCounts,
        json: jsonCounts,
        tolerance,
      });

      // (4) Snapshot completo dos parâmetros da UI + config vigente.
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
          comparisonMode: tolerance.mode ?? "strict",
          toleranceConfig: tolerance,
          expectedKeys,
          diffConfigVersion: CFG.version,
          browser: testInfo.project.name,
        },
      };

      const checksumMap: Record<
        string,
        { md5?: string | null; sha256?: string | null; filename?: string }
      > = {};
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
