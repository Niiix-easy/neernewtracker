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

/**
 * Nota sobre MIME: como o browser gera blobs client-side, o Content-Type HTTP
 * não trafega. Interceptamos `new Blob()` no window para capturar o `type`
 * declarado no momento da criação — é o que a app promete ao servidor/serviço
 * que consumir o download. Complementamos com magic-bytes e byte-length > 0.
 */
async function trackBlobMimes(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    (window as any).__blobMimes = [];
    const Orig = window.Blob;
    (window as any).Blob = function (parts: BlobPart[], opts?: BlobPropertyBag) {
      const b = new Orig(parts, opts);
      (window as any).__blobMimes.push({ type: opts?.type || b.type || "", size: b.size });
      return b;
    } as unknown as typeof window.Blob;
    (window as any).Blob.prototype = Orig.prototype;
  });
}
async function lastBlobMime(page: import("@playwright/test").Page): Promise<{ type: string; size: number }> {
  return await page.evaluate(() => {
    const arr = (window as any).__blobMimes as Array<{ type: string; size: number }>;
    return arr[arr.length - 1] || { type: "", size: 0 };
  });
}

test.describe("diff aggregator — exports", () => {
  let fixture: { root: string; indexUrl: string };
  test.beforeAll(() => { fixture = makeFixture(); });

  test("CSV de comparação: MIME text/csv, header e conteúdo não vazio", async ({ page }) => {
    await trackBlobMimes(page);
    await page.goto(fixture.indexUrl);
    await page.locator("#toggle-cmp").click();
    await expect(page.locator("#comparison-panel.show")).toBeVisible();

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-cmp-csv").click(),
    ]);
    expect(dl.suggestedFilename()).toBe("run-diff-comparison-filtered.csv");
    const buf = readFileSync((await dl.path())!);
    expect(buf.length).toBeGreaterThan(50);
    const text = buf.toString("utf8");
    expect(text.split("\n")[0]).toContain("combo,baselineStatus,candidateStatus,category,reason");
    expect(text).toMatch(/job-1__24h.*newlyDivergent.*expired/);
    expect(text).toMatch(/resolved.*denied/);
    const mime = await lastBlobMime(page);
    expect(mime.type).toMatch(/^text\/csv/);
    expect(mime.size).toBe(buf.length);
  });

  test("JSON de comparação: MIME application/json e schema válido", async ({ page }) => {
    await trackBlobMimes(page);
    await page.goto(fixture.indexUrl);
    await page.locator("#toggle-cmp").click();
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-cmp-json").click(),
    ]);
    expect(dl.suggestedFilename()).toBe("run-diff-comparison-filtered.json");
    const buf = readFileSync((await dl.path())!);
    expect(buf.length).toBeGreaterThan(20);
    const payload = JSON.parse(buf.toString("utf8"));
    expect(payload.schema).toBe("run-diff-comparison-filtered/v1");
    expect(Array.isArray(payload.combos)).toBe(true);
    expect(payload.totals.newlyDivergentReasons).toBeGreaterThanOrEqual(1);
    const mime = await lastBlobMime(page);
    expect(mime.type).toMatch(/^application\/json/);
  });

  test("Gráfico SVG: MIME image/svg+xml + XML root válido; PNG: magic bytes + MIME image/png", async ({ page }) => {
    await trackBlobMimes(page);
    await page.goto(fixture.indexUrl);
    await page.locator("#toggle-cmp").click();
    await expect(page.locator("#chart-svg")).toBeVisible();

    const [svgDl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-chart-svg").click(),
    ]);
    expect(svgDl.suggestedFilename()).toBe("cross-format-diff-chart.svg");
    const svgBuf = readFileSync((await svgDl.path())!);
    expect(svgBuf.length).toBeGreaterThan(100);
    const svgText = svgBuf.toString("utf8");
    expect(svgText).toMatch(/<svg[\s>]/);
    expect(svgText).toContain('xmlns="http://www.w3.org/2000/svg"');
    const svgMime = await lastBlobMime(page);
    expect(svgMime.type).toMatch(/^image\/svg\+xml/);

    const [pngDl] = await Promise.all([
      page.waitForEvent("download", { timeout: 10_000 }),
      page.locator("#export-chart-png").click(),
    ]);
    expect(pngDl.suggestedFilename()).toBe("cross-format-diff-chart.png");
    const pngBuf = readFileSync((await pngDl.path())!);
    expect(pngBuf.length).toBeGreaterThan(200);
    expect(pngBuf.slice(0, 8).toString("hex")).toBe("89504e470d0a1a0a"); // magic PNG completo
    const pngMime = await lastBlobMime(page);
    expect(pngMime.type).toBe("image/png");
  });

  test("ZIP: MIME application/zip, magic bytes PK e todos os artefatos filtrados", async ({ page }) => {
    await trackBlobMimes(page);
    await page.goto(fixture.indexUrl);
    await page.locator("#toggle-cmp").click();
    await expect(page.locator("#chart-svg")).toBeVisible();

    const [dl] = await Promise.all([
      page.waitForEvent("download", { timeout: 15_000 }),
      page.locator("#export-zip").click(),
    ]);
    expect(dl.suggestedFilename()).toBe("cross-format-diff-bundle.zip");
    const buf = readFileSync((await dl.path())!);
    expect(buf.length).toBeGreaterThan(300);
    // PK\x03\x04 = ZIP local file header
    expect(buf.slice(0, 4).toString("hex")).toBe("504b0304");

    const mime = await lastBlobMime(page);
    expect(mime.type).toBe("application/zip");

    // Confere entradas por nome no diretório central: procura strings ASCII do filename.
    const asStr = buf.toString("binary");
    for (const name of [
      "manifest.json",
      "run-diff-comparison-filtered.json",
      "run-diff-comparison-filtered.csv",
      "cross-format-diff-filtered.csv",
      "chart.svg",
    ]) {
      expect(asStr.includes(name), `zip deve conter ${name}`).toBe(true);
    }
  });

  test("URL persiste página e filtros; recarregar reabre a mesma visualização", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    await page.locator("#toggle-cmp").click();
    await page.locator("#q").fill("job-1");
    await page.locator("#show-ok").uncheck();
    // aguarda debounce
    await page.waitForTimeout(250);
    const url = page.url();
    expect(url).toMatch(/[?&]q=job-1/);
    expect(url).toMatch(/[?&]cmp=1/);
    expect(url).toMatch(/[?&]s=/);

    await page.goto(url);
    await expect(page.locator("#q")).toHaveValue("job-1");
    await expect(page.locator("#show-ok")).not.toBeChecked();
    await expect(page.locator("#comparison-panel.show")).toBeVisible();
  });
});

});
