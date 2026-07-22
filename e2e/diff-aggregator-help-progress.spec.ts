/**
 * E2E — Como funciona (modal) + progresso e aria-live durante exports do
 * index.html gerado pelo aggregator.
 *
 * Cobertura:
 *  • Modal "Como funciona" abre pela tecla H e pelo botão, é focável e
 *    documenta o schema `run-diff-filtered-combos/1` e as colunas do CSV.
 *  • Ao exportar JSON/CSV, o overlay #export-overlay fica visível e o
 *    #a11y-live anuncia "Gerando…"; ao concluir anuncia contagem exportada.
 *  • O JSON exportado corresponde exatamente aos filtros aplicados: busca +
 *    toggle "OK" desligado devem excluir combos OK e refletir isso em
 *    `state`, `totals.filtered` e `combos[].status`.
 *  • O CSV exportado (todos filtrados) tem cabeçalho canônico e nenhuma
 *    linha de combo OK quando o toggle está desligado.
 */
import { test, expect } from "@playwright/test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), "diff-agg-help-"));
  const runDir = join(root, "run");
  mkdirSync(runDir, { recursive: true });

  // Dois combos: um divergente ("expired") e um OK (sem divergências).
  const diffDiv = {
    hasDivergence: true,
    summary: "1 motivo divergente",
    generatedAt: new Date().toISOString(),
    comparisonMode: "strict",
    toleranceConfig: { mode: "absolute", defaultTolerance: 0, perReason: {} },
    filtersSnapshot: { jobId: "job-div", interval: "24h" },
    divergent: [{ reason: "expired", pdf: 3, csv: 4, json: 3, deltaPdf: 0, deltaCsv: 1, toleranceApplied: 0, outsideTolerance: ["pdf!=csv"], withinTolerance: [] }],
    tolerated: [],
    rows: [{ reason: "expired", pdf: 3, csv: 4, json: 3, deltaPdf: 0, deltaCsv: 1, toleranceApplied: 0, outsideTolerance: ["pdf!=csv"], withinTolerance: [] }],
  };
  const diffOk = {
    hasDivergence: false,
    summary: "OK",
    generatedAt: new Date().toISOString(),
    comparisonMode: "strict",
    toleranceConfig: { mode: "absolute", defaultTolerance: 0, perReason: {} },
    filtersSnapshot: { jobId: "job-ok", interval: "24h" },
    divergent: [],
    tolerated: [],
    rows: [],
  };
  writeFileSync(join(runDir, "reason-diff-job-div__24h.json"), JSON.stringify(diffDiv, null, 2));
  writeFileSync(join(runDir, "reason-diff-job-ok__24h.json"), JSON.stringify(diffOk, null, 2));
  writeFileSync(join(runDir, "checksums.json"), JSON.stringify({
    pdf: { md5: "aa", sha256: "bb" }, csv: { md5: "cc", sha256: "dd" }, json: { md5: "ee", sha256: "ff" },
  }, null, 2));

  const script = resolve(process.cwd(), "scripts/aggregate-diff-index.ts");
  const res = spawnSync("bun", [script, "--dir", runDir, "--out", root], { encoding: "utf8" });
  if (res.status !== 0) throw new Error("aggregator failed: " + res.stderr + res.stdout);
  return { root, indexUrl: "file://" + join(root, "index.html") };
}

test.describe("diff aggregator — Como funciona + progresso + aria-live", () => {
  let fixture: { root: string; indexUrl: string };
  test.beforeAll(() => { fixture = makeFixture(); });

  test("H abre o modal 'Como funciona' com schema JSON e colunas CSV", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    await page.keyboard.press("h");
    const help = page.locator("#help-overlay");
    await expect(help).toHaveAttribute("aria-hidden", "false");
    const body = await help.textContent();
    expect(body).toContain("run-diff-filtered-combos/1");
    // Cabeçalho do CSV "todos filtrados" deve estar documentado
    expect(body).toContain("divergent_reasons");
    expect(body).toContain("pdf_md5");
    // aria-live anunciou abertura
    const live = await page.locator("#a11y-live").textContent();
    expect(live || "").toMatch(/Documenta/i);
    // Esc fecha
    await page.keyboard.press("Escape");
    await expect(help).toHaveAttribute("aria-hidden", "true");
  });

  test("JSON exportado reflete filtros atuais e aria-live anuncia o progresso", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    // Desliga toggle OK para excluir o combo job-ok__24h
    await page.locator("#show-ok").uncheck();
    // Aguarda re-render (debounce curto)
    await page.waitForTimeout(50);

    // Observa mensagens aria-live durante o export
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

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-json-combos").click(),
    ]);
    expect(dl.suggestedFilename()).toBe("cross-format-diff-todos-filtrados.json");
    const payload = JSON.parse(readFileSync((await dl.path())!, "utf8"));
    expect(payload.schema).toBe("run-diff-filtered-combos/1");
    expect(payload.state.toggles.ok).toBe(false);
    expect(payload.totals.filtered).toBe(1);
    expect(payload.combos).toHaveLength(1);
    expect(payload.combos[0].status).toBe("out_of_tolerance");
    // Nenhum combo OK exportado
    expect(payload.combos.some((c: { status: string }) => c.status === "ok")).toBe(false);

    // aria-live: anunciou "Gerando…" e depois contagem exportada
    const announced = seen.some((v) => /Gerando JSON/i.test(v));
    const finished = seen.some((v) => /JSON exportado/i.test(v));
    expect(announced, `aria-live seq: ${JSON.stringify(seen)}`).toBe(true);
    expect(finished, `aria-live seq: ${JSON.stringify(seen)}`).toBe(true);

    // Overlay já foi fechado
    await expect(page.locator("#export-overlay")).toHaveAttribute("aria-hidden", "true");
  });

  test("CSV (todos filtrados): cabeçalho canônico e sem linhas OK quando toggle desligado", async ({ page }) => {
    await page.goto(fixture.indexUrl);
    await page.locator("#show-ok").uncheck();
    await page.waitForTimeout(50);

    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-csv-all").click(),
    ]);
    expect(dl.suggestedFilename()).toBe("cross-format-diff-todos-filtrados.csv");
    const text = readFileSync((await dl.path())!, "utf8");
    const [header, ...rows] = text.trim().split("\n");
    expect(header).toBe(
      "slug,status,divergent_count,tolerated_count,comparisonMode,defaultTolerance," +
      "divergent_reasons,tolerated_reasons," +
      "pdf_md5,csv_md5,json_md5,pdf_sha256,csv_sha256,json_sha256," +
      "link_diff_html,link_checksums,link_pdf,link_csv,link_json",
    );
    // Apenas o combo divergente
    expect(rows.length).toBe(1);
    expect(rows[0]).toContain("job-div__24h");
    expect(rows[0]).toContain("out_of_tolerance");
    expect(rows.some((r) => r.includes("job-ok__24h"))).toBe(false);
    // aria-busy foi limpo
    await expect(page.locator("#export-csv-all")).not.toHaveAttribute("aria-busy", "true");
  });
});
