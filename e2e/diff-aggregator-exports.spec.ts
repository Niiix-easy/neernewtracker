/**
 * E2E — index.html gerado por `scripts/aggregate-diff-index.ts`:
 *   • Botão "⬇︎ CSV (comparação)" baixa CSV com combos × motivos × checksums.
 *   • Botão "⬇︎ JSON (comparação)" baixa JSON filtrado.
 *   • Botões "SVG" e "PNG" do gráfico exportam a imagem.
 *   • `diff-details.html` exporta CSV do combo+reason selecionado.
 */
import { test, expect } from "@playwright/test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), "diff-agg-"));
  const runDir = join(root, "run");
  mkdirSync(runDir, { recursive: true });

  const diff = {
    hasDivergence: true,
    summary: "1 motivo divergente",
    generatedAt: new Date().toISOString(),
    comparisonMode: "strict",
    toleranceConfig: { mode: "absolute", defaultTolerance: 0, perReason: {} },
    filtersSnapshot: { jobId: "job-1", interval: "24h" },
    divergent: [
      { reason: "expired", pdf: 3, csv: 4, json: 3, deltaPdf: 0, deltaCsv: 1, toleranceApplied: 0, outsideTolerance: ["pdf!=csv"], withinTolerance: [] },
    ],
    tolerated: [],
    rows: [
      { reason: "expired", pdf: 3, csv: 4, json: 3, deltaPdf: 0, deltaCsv: 1, toleranceApplied: 0, outsideTolerance: ["pdf!=csv"], withinTolerance: [] },
    ],
  };
  writeFileSync(join(runDir, "reason-diff-job-1__24h.json"), JSON.stringify(diff, null, 2));
  writeFileSync(join(runDir, "checksums.json"), JSON.stringify({
    pdf: { md5: "aaa", sha256: "bbb" },
    csv: { md5: "ccc", sha256: "ddd" },
    json: { md5: "eee", sha256: "fff" },
  }, null, 2));

  const cmp = {
    schema: "run-diff-comparison/v1",
    baseline: { runId: "run-A" },
    candidate: { runId: "run-B" },
    totals: { pairedCombos: 1, newlyDivergentReasons: 1, resolvedReasons: 1, stillDivergentReasons: 0, toleranceShiftReasons: 0 },
    combos: [{
      slug: "job-1__24h",
      baselineStatus: "ok",
      candidateStatus: "diverged",
      newlyDivergent: [{ reason: "expired" }],
      resolved: [{ reason: "denied" }],
      stillDivergent: [],
      toleranceShift: [],
    }],
  };
  writeFileSync(join(root, "run-diff-comparison.json"), JSON.stringify(cmp, null, 2));

  const script = resolve(process.cwd(), "scripts/aggregate-diff-index.ts");
  const res = spawnSync("bun", [script, "--dir", runDir, "--out", root], { encoding: "utf8" });
  if (res.status !== 0) throw new Error("aggregator failed: " + res.stderr + res.stdout);
  return { root, indexUrl: "file://" + join(root, "index.html") };
}

test.describe("diff aggregator — exports", () => {
  let fixture: { root: string; indexUrl: string };
  test.beforeAll(() => { fixture = makeFixture(); });

  test("exporta CSV de comparação com header e ao menos uma linha", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    await page.locator("#toggle-cmp").click();
    await expect(page.locator("#comparison-panel.show")).toBeVisible();

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-cmp-csv").click(),
    ]);
    expect(dl.suggestedFilename()).toBe("run-diff-comparison-filtered.csv");
    const path = await dl.path();
    const text = readFileSync(path!, "utf8");
    expect(text.split("\n")[0]).toContain("combo,baselineStatus,candidateStatus,category,reason");
    expect(text).toMatch(/job-1__24h.*newlyDivergent.*expired/);
    expect(text).toMatch(/resolved.*denied/);
  });

  test("exporta JSON de comparação filtrado", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    await page.locator("#toggle-cmp").click();
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-cmp-json").click(),
    ]);
    expect(dl.suggestedFilename()).toBe("run-diff-comparison-filtered.json");
    const payload = JSON.parse(readFileSync((await dl.path())!, "utf8"));
    expect(payload.schema).toBe("run-diff-comparison-filtered/v1");
    expect(Array.isArray(payload.combos)).toBe(true);
    expect(payload.totals.newlyDivergentReasons).toBeGreaterThanOrEqual(1);
  });

  test("exporta gráfico como SVG e PNG", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    await page.locator("#toggle-cmp").click();
    await expect(page.locator("#chart-svg")).toBeVisible();

    const [svgDl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-chart-svg").click(),
    ]);
    expect(svgDl.suggestedFilename()).toBe("cross-format-diff-chart.svg");
    const svgText = readFileSync((await svgDl.path())!, "utf8");
    expect(svgText).toContain("<svg");

    const [pngDl] = await Promise.all([
      page.waitForEvent("download", { timeout: 8_000 }),
      page.locator("#export-chart-png").click(),
    ]);
    expect(pngDl.suggestedFilename()).toBe("cross-format-diff-chart.png");
    const pngBuf = readFileSync((await pngDl.path())!);
    // PNG magic bytes
    expect(pngBuf.slice(0, 4).toString("hex")).toBe("89504e47");
  });
});
