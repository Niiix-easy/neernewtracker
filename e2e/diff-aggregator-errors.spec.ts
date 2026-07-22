/**
 * E2E — index.html exibe #load-errors quando run-diff-summary.json ou
 * run-diff-comparison.json estão ausentes/malformados, e não deve quebrar
 * a UI (botões continuam presentes, ainda que sem dados).
 */
import { test, expect } from "@playwright/test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

function buildAndCorrupt(mode: "missing-summary" | "invalid-comparison") {
  const root = mkdtempSync(join(tmpdir(), "diff-agg-err-"));
  const runDir = join(root, "run");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "reason-diff-x.json"), JSON.stringify({
    hasDivergence: false, summary: "", generatedAt: new Date().toISOString(),
    comparisonMode: "strict", toleranceConfig: { mode: "absolute", defaultTolerance: 0, perReason: {} },
    filtersSnapshot: {}, divergent: [], tolerated: [], rows: [],
  }));
  const script = resolve(process.cwd(), "scripts/aggregate-diff-index.ts");
  const res = spawnSync("bun", [script, "--dir", runDir, "--out", root], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(res.stderr);

  const idx = join(root, "index.html");
  let html = readFileSync(idx, "utf8");
  if (mode === "missing-summary") {
    html = html.replace(
      /<script id="run-summary"[^>]*>[\s\S]*?<\/script>/,
      '<script id="run-summary" type="application/json">null</script>',
    );
  } else {
    html = html.replace(
      /<script id="run-comparison"[^>]*>[\s\S]*?<\/script>/,
      '<script id="run-comparison" type="application/json">{not valid json</script>',
    );
  }
  writeFileSync(idx, html);
  return "file://" + idx;
}

test.describe("diff aggregator — erros de carregamento", () => {
  test("exibe #load-errors quando run-diff-summary.json está ausente", async ({ page }) => {
    const url = buildAndCorrupt("missing-summary");
    await page.goto(url);
    const err = page.locator("#load-errors");
    await expect(err).toBeVisible();
    await expect(err).toContainText(/run-diff-summary\.json/i);
    // UI segue funcional
    await expect(page.locator("#toggle-cmp")).toBeVisible();
    await expect(page.locator("#export-cmp-csv")).toBeVisible();
  });

  test("exibe #load-errors quando run-diff-comparison.json é inválido", async ({ page }) => {
    const url = buildAndCorrupt("invalid-comparison");
    await page.goto(url);
    const err = page.locator("#load-errors");
    await expect(err).toBeVisible();
    await expect(err).toContainText(/run-comparison|JSON inválido/i);
  });
});
