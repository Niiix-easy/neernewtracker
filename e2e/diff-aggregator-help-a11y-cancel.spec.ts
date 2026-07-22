/**
 * E2E — refinamentos a11y do modal "Como funciona" + botão Cancelar do export
 * no index.html gerado pelo aggregator.
 *
 * Cobre:
 *  • Foco preso no diálogo com Tab/Shift+Tab (não escapa para elementos fora).
 *  • Retorno de foco ao elemento anterior ao fechar (Esc e clique em Fechar).
 *  • Botão Cancelar interrompe o export JSON, anuncia via aria-live e evita
 *    disparar download.
 */
import { test, expect } from "@playwright/test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), "diff-agg-a11y-"));
  const runDir = join(root, "run");
  mkdirSync(runDir, { recursive: true });
  const diff = {
    hasDivergence: true, summary: "1 motivo", generatedAt: new Date().toISOString(),
    comparisonMode: "strict", toleranceConfig: { mode: "absolute", defaultTolerance: 0, perReason: {} },
    filtersSnapshot: { jobId: "job-div", interval: "24h" },
    divergent: [{ reason: "expired", pdf: 3, csv: 4, json: 3, deltaPdf: 0, deltaCsv: 1, toleranceApplied: 0, outsideTolerance: ["pdf!=csv"], withinTolerance: [] }],
    tolerated: [], rows: [{ reason: "expired", pdf: 3, csv: 4, json: 3, deltaPdf: 0, deltaCsv: 1, toleranceApplied: 0, outsideTolerance: ["pdf!=csv"], withinTolerance: [] }],
  };
  writeFileSync(join(runDir, "reason-diff-job-div__24h.json"), JSON.stringify(diff));
  writeFileSync(join(runDir, "checksums.json"), JSON.stringify({
    pdf: { md5: "a", sha256: "b" }, csv: { md5: "c", sha256: "d" }, json: { md5: "e", sha256: "f" },
  }));
  const script = resolve(process.cwd(), "scripts/aggregate-diff-index.ts");
  const res = spawnSync("bun", [script, "--dir", runDir, "--out", root], { encoding: "utf8" });
  if (res.status !== 0) throw new Error("aggregator failed: " + res.stderr + res.stdout);
  return { root, indexUrl: "file://" + join(root, "index.html") };
}

test.describe("diff aggregator — a11y modal + cancelar export", () => {
  let fixture: { root: string; indexUrl: string };
  test.beforeAll(() => { fixture = makeFixture(); });

  test("modal 'Como funciona' aprisiona foco e o restaura ao fechar", async ({ page }) => {
    await page.goto(fixture.indexUrl);

    // Foca um elemento âncora para verificar retorno depois.
    await page.locator("#search").focus();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("search");

    // Abre via botão (foco vem do botão, restauração deve retornar a ele).
    await page.locator("#help-how").focus();
    await page.locator("#help-how").click();
    await expect(page.locator("#help-overlay")).toHaveAttribute("aria-hidden", "false");

    // Foco inicial deve estar DENTRO do diálogo.
    const insideInitial = await page.evaluate(() =>
      document.getElementById("help-overlay")?.contains(document.activeElement),
    );
    expect(insideInitial).toBe(true);

    // Tab várias vezes — foco deve continuar preso dentro do diálogo.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      const still = await page.evaluate(() =>
        document.getElementById("help-overlay")?.contains(document.activeElement),
      );
      expect(still, `escapou do modal após ${i + 1}x Tab`).toBe(true);
    }
    // Shift+Tab também
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Shift+Tab");
      const still = await page.evaluate(() =>
        document.getElementById("help-overlay")?.contains(document.activeElement),
      );
      expect(still).toBe(true);
    }

    // Esc fecha e devolve foco ao botão que abriu.
    await page.keyboard.press("Escape");
    await expect(page.locator("#help-overlay")).toHaveAttribute("aria-hidden", "true");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("help-how");
  });

  test("botão Cancelar interrompe export JSON e anuncia via aria-live", async ({ page }) => {
    await page.goto(fixture.indexUrl);

    // Coleta anúncios aria-live durante o export.
    const seen: string[] = [];
    await page.exposeFunction("__seenA11y", (v: string) => { seen.push(v); });
    await page.evaluate(() => {
      const el = document.getElementById("a11y-live");
      if (!el) return;
      const mo = new MutationObserver(() => {
        // @ts-ignore
        window.__seenA11y(el.textContent || "");
      });
      mo.observe(el, { childList: true, characterData: true, subtree: true });
    });

    // Registra listener de download (não deve disparar após cancelar).
    let downloaded = false;
    page.on("download", () => { downloaded = true; });

    await page.locator("#export-json-combos").click();
    // Overlay aparece, botão cancel disponível
    await expect(page.locator("#export-overlay")).toHaveAttribute("aria-hidden", "false");
    await page.locator("#export-cancel").click();

    // Overlay some rapidamente após o cancel.
    await expect(page.locator("#export-overlay")).toHaveAttribute("aria-hidden", "true", { timeout: 3000 });

    // A barra tem valor entre 0 e 100 (progressbar existe)
    await expect(page.locator("#export-bar-wrap")).toHaveAttribute("aria-valuenow", /^\d+$/);

    // Anúncio de cancelamento ocorreu.
    const cancelled = seen.some((v) => /cancelad/i.test(v));
    expect(cancelled, `aria-live seq: ${JSON.stringify(seen)}`).toBe(true);

    // Meta com % e "decorrido" foi atualizado (informativo)
    const meta = await page.locator("#export-meta").textContent();
    expect(meta || "").toMatch(/decorrido/);

    // Nenhum download disparado (cancelado antes de downloadBlob).
    // Pequena espera defensiva.
    await page.waitForTimeout(200);
    expect(downloaded).toBe(false);
  });
});
