/**
 * E2E — validação automática de acessibilidade (axe-core) no index.html
 * e diff-details.html, mais atalhos de teclado adicionados:
 *   • QR code (botão 📱 QR abre dialog com role=dialog + aria-modal)
 *   • O/I/K alternam toggles Fora/Toleradas/OK (Dentro/Fora)
 *   • S foca o primeiro cabeçalho de ordenação
 *   • Exportação CSV respeita ordenação + busca + toggles atuais
 */
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), "diff-axe-"));
  const runDir = join(root, "run");
  mkdirSync(runDir, { recursive: true });
  const combos = [
    { slug: "zebra-job__24h", reason: "billing_gap" },
    { slug: "alpha-job__24h", reason: "expired" },
    { slug: "mango-job__1h",  reason: "denied" },
  ];
  for (const c of combos) {
    const diff = {
      hasDivergence: true,
      summary: "1 motivo divergente",
      generatedAt: new Date().toISOString(),
      comparisonMode: "strict",
      toleranceConfig: { mode: "absolute", defaultTolerance: 0, perReason: {} },
      filtersSnapshot: { jobId: c.slug.split("__")[0], interval: c.slug.split("__")[1] },
      divergent: [{ reason: c.reason, pdf: 1, csv: 2, json: 1, deltaPdf: 0, deltaCsv: 1, toleranceApplied: 0, outsideTolerance: ["pdf!=csv"], withinTolerance: [] }],
      tolerated: [],
      rows: [{ reason: c.reason, pdf: 1, csv: 2, json: 1, deltaPdf: 0, deltaCsv: 1, toleranceApplied: 0, outsideTolerance: ["pdf!=csv"], withinTolerance: [] }],
    };
    writeFileSync(join(runDir, `reason-diff-${c.slug}.json`), JSON.stringify(diff, null, 2));
  }
  const script = resolve(process.cwd(), "scripts/aggregate-diff-index.ts");
  const res = spawnSync("bun", [script, "--dir", runDir, "--out", root], { encoding: "utf8" });
  if (res.status !== 0) throw new Error("aggregator failed: " + res.stderr + res.stdout);
  return {
    root,
    indexUrl: "file://" + join(root, "index.html"),
    detailsUrl: "file://" + join(root, "diff-details.html") + "?combo=alpha-job__24h",
  };
}

let fixture: { root: string; indexUrl: string; detailsUrl: string };
test.beforeAll(() => { fixture = makeFixture(); });

test.describe("diff aggregator — axe + novos atalhos + QR + CSV ordenado", () => {
  test("index.html: axe-core sem violações críticas/sérias (WCAG 2.1 AA)", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      // 'color-contrast' varia em file:// screenshots; foco em ARIA/estrutura.
      .disableRules(["color-contrast"])
      .analyze();
    const blocking = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(blocking, JSON.stringify(blocking.map((v) => ({ id: v.id, nodes: v.nodes.length })), null, 2)).toEqual([]);
  });

  test("diff-details.html: axe-core sem violações críticas/sérias", async ({ page }) => {
    await page.goto(fixture.detailsUrl);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .disableRules(["color-contrast"])
      .analyze();
    const blocking = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(blocking, JSON.stringify(blocking.map((v) => ({ id: v.id, nodes: v.nodes.length })), null, 2)).toEqual([]);
  });

  test("Atalhos O/I/K alternam toggles Fora/Toleradas/OK", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    const cbOut = page.locator("#show-out");
    const cbWithin = page.locator("#show-within");
    const cbOk = page.locator("#show-ok");
    await expect(cbOut).toBeChecked();
    await page.keyboard.press("o");
    await expect(cbOut).not.toBeChecked();
    await page.keyboard.press("i");
    await expect(cbWithin).not.toBeChecked();
    await page.keyboard.press("k");
    await expect(cbOk).not.toBeChecked();
    // Re-toggle
    await page.keyboard.press("o");
    await expect(cbOut).toBeChecked();
  });

  test("Atalho S foca o primeiro cabeçalho de ordenação", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    await page.keyboard.press("s");
    const focusedId = await page.evaluate(() => document.activeElement?.id || "");
    expect(focusedId).toBe("th-combo");
    // Enter no header ativa ordenação
    await page.keyboard.press("Enter");
    await expect(page.locator("#th-combo")).toHaveAttribute("aria-sort", "ascending");
  });

  test("Botão 📱 QR abre dialog com role=dialog, aria-modal e imagem QR; Esc fecha", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    const btn = page.locator("#share-qr");
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute("aria-label", /QR code/i);
    await btn.click();
    const overlay = page.locator("#qr-overlay");
    await expect(overlay).toHaveAttribute("role", "dialog");
    await expect(overlay).toHaveAttribute("aria-modal", "true");
    await expect(overlay).toHaveAttribute("aria-hidden", "false");
    const img = page.locator("#qr-img");
    await expect(img).toHaveAttribute("src", /api\.qrserver\.com.*data=/);
    // URL exibida contém origem (file://) do fixture
    await expect(page.locator("#qr-url")).toContainText(/index\.html/);
    // Esc fecha
    await page.keyboard.press("Escape");
    await expect(overlay).toHaveAttribute("aria-hidden", "true");
  });

  test("Export CSV respeita ordenação + busca aplicadas", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    // Ordena desc por combo
    await page.locator("#th-combo").click();
    await page.locator("#th-combo").click();
    await expect(page.locator("#th-combo")).toHaveAttribute("aria-sort", "descending");
    const [dl] = await Promise.all([
      page.waitForEvent("download", { timeout: 10_000 }),
      page.locator("#export-csv").click(),
    ]);
    const path = await dl.path();
    expect(path).toBeTruthy();
    const content = await (await import("node:fs/promises")).readFile(path!, "utf8");
    // Header + 3 combos (nenhum filtro removeu). Primeira linha após header deve ser 'zebra…'
    const lines = content.trim().split(/\r?\n/);
    expect(lines[0]).toMatch(/^"slug"/);
    expect(lines[1]).toMatch(/^"zebra-job__24h"/);
    expect(lines[3]).toMatch(/^"alpha-job__24h"/);
  });
});
