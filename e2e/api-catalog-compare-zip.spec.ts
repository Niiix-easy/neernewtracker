/**
 * E2E: exportação ZIP da comparação (cmpA/cmpB) do catálogo de APIs.
 *
 * Verifica:
 *   1. O ZIP contém exatamente: PDF, CSV estendido, timeline (PNG+SVG),
 *      heatmap (PNG+SVG), README.txt e MANIFEST.json.
 *   2. O MANIFEST.json declara algorithm=SHA-256 e checksums que batem
 *      com o hash real de cada arquivo dentro do ZIP.
 *   3. Cancelar no meio da geração encerra o processo sem baixar arquivo
 *      corrompido/parcial (nenhum download disparado).
 */
import { test, expect } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import JSZip from "jszip";

test.describe("API catalog — ZIP export & cancel", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/admin/api-catalog");
    // Requer que haja histórico já carregado com pelo menos duas execuções.
    const history = page.getByRole("button", { name: /histórico|hist\u00f3rico/i }).first();
    if (!(await history.count())) test.skip(true, "Sem histórico — execute testes prévios");
    await history.click();
    const rows = page.locator('[data-testid^="api-catalog-history-row-"]');
    if ((await rows.count()) < 2) test.skip(true, "Menos de duas execuções");
    await rows.nth(0).getByRole("checkbox").check();
    await rows.nth(1).getByRole("checkbox").check();
    await expect(page.getByTestId("api-catalog-compare")).toBeVisible();
  });

  test("ZIP contém todos os artefatos esperados com checksums SHA-256 válidos", async ({ page }, testInfo) => {
    const zipBtn = page.getByTestId("api-catalog-compare-export-zip");
    await expect(zipBtn).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 60_000 }),
      zipBtn.click(),
    ]);
    const suggested = download.suggestedFilename();
    expect(suggested).toMatch(/\.zip$/i);
    const path = await download.path();
    expect(path).toBeTruthy();

    const raw = await readFile(path!);
    await testInfo.attach(suggested, { body: raw, contentType: "application/zip" });

    const zip = await JSZip.loadAsync(raw);
    const names = Object.keys(zip.files).sort();

    // Deve conter cada tipo de artefato + manifest + readme.
    const pdfs = names.filter((n) => n.endsWith(".pdf"));
    const csvs = names.filter((n) => n.endsWith(".csv"));
    const pngs = names.filter((n) => n.endsWith(".png"));
    const svgs = names.filter((n) => n.endsWith(".svg"));
    expect(pdfs, "PDF ausente").toHaveLength(1);
    expect(csvs, "CSV estendido ausente").toHaveLength(1);
    expect(pngs, "PNGs (timeline+heatmap) ausentes").toHaveLength(2);
    expect(svgs, "SVGs (timeline+heatmap) ausentes").toHaveLength(2);
    expect(names).toContain("README.txt");
    expect(names).toContain("MANIFEST.json");

    // Timeline e heatmap presentes em ambos formatos.
    expect(pngs.some((n) => /timeline/i.test(n))).toBe(true);
    expect(pngs.some((n) => /heatmap/i.test(n))).toBe(true);
    expect(svgs.some((n) => /timeline/i.test(n))).toBe(true);
    expect(svgs.some((n) => /heatmap/i.test(n))).toBe(true);

    // Valida MANIFEST.json + checksums SHA-256 reais.
    const manifestRaw = await zip.files["MANIFEST.json"].async("string");
    const manifest = JSON.parse(manifestRaw) as {
      algorithm?: string;
      files: Array<{ file: string; bytes: number; sha256: string }>;
    };
    expect(manifest.algorithm).toBe("SHA-256");
    expect(manifest.files.length).toBeGreaterThanOrEqual(6);

    for (const entry of manifest.files) {
      const file = zip.files[entry.file];
      expect(file, `arquivo listado no manifest não está no ZIP: ${entry.file}`).toBeTruthy();
      const bytes = await file.async("uint8array");
      expect(bytes.byteLength).toBe(entry.bytes);
      const digest = createHash("sha256").update(bytes).digest("hex");
      expect(digest, `SHA-256 divergente para ${entry.file}`).toBe(entry.sha256);
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  test("Cancelar durante a geração não dispara download nem gera ZIP parcial", async ({ page }) => {
    const zipBtn = page.getByTestId("api-catalog-compare-export-zip");
    const cancelBtn = page.getByTestId("api-catalog-compare-cancel-zip");

    let downloadFired = false;
    page.on("download", () => {
      downloadFired = true;
    });

    await zipBtn.click();
    // Cancel aparece só enquanto está empacotando; espera por ele.
    await expect(cancelBtn).toBeVisible({ timeout: 10_000 });
    await cancelBtn.click();

    // Botão deve voltar ao estado inicial (não desabilitado) e nenhum
    // download parcial deve ter sido disparado.
    await expect(zipBtn).toBeEnabled({ timeout: 10_000 });
    await expect(cancelBtn).toBeHidden();

    // Pequena espera para captar downloads que estivessem em flight.
    await page.waitForTimeout(500);
    expect(downloadFired, "ZIP parcial foi baixado após cancelamento").toBe(false);
  });
});
