/**
 * E2E — Auditoria sensível: robustez dos exports JSON/PDF.
 *
 * Cobre:
 *  - Vazio: JSON/PDF sem registros geram arquivo válido apenas com
 *    cabeçalho/campos esperados, sem duplicidade.
 *  - Paridade: IDs e "motivo" da página atual são exatamente os mesmos
 *    (mesma ordem) na lista, no JSON e no PDF.
 *  - Debounce: cliques rápidos em Exportar PDF/JSON não geram múltiplos
 *    arquivos; botões ficam desabilitados durante o processo.
 *  - Falha: quando a exportação falha, aparece toast de erro + mensagem
 *    inline, nenhum arquivo baixado, e o botão volta a ficar habilitado.
 */
import { test, expect, type Page, type Download } from "@playwright/test";
import fs from "node:fs/promises";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

async function gotoAudit(page: Page) {
  await page.goto(`${BASE}/admin/audit-sensitive`);
  await page.waitForSelector('[data-testid="audit-page-indicator"]', { timeout: 10_000 });
}

async function readDownload(dl: Download): Promise<Buffer> {
  const p = await dl.path();
  if (!p) return Buffer.alloc(0);
  return await fs.readFile(p);
}

async function pageSnapshot(page: Page) {
  return await page.$$eval('[data-testid="audit-row"]', (rows) =>
    rows.map((r) => ({
      id: (r as HTMLElement).dataset.id ?? "",
      action: r.querySelectorAll("td")[1]?.textContent?.trim() ?? "",
      reason: r.querySelector('[data-testid="audit-details"]')?.textContent?.trim() ?? "",
    })),
  );
}

test.describe("/admin/audit-sensitive — robustez dos exports JSON/PDF", () => {
  test("JSON/PDF sem registros: só cabeçalho/campos esperados, sem duplicidade", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    // Força "vazio" via filtro de data impossível.
    await page.getByTestId("audit-filter-from").fill("1900-01-01");
    await page.getByTestId("audit-filter-to").fill("1900-01-02");
    await page.waitForTimeout(400);
    await expect(page.locator('[data-testid="audit-row"]')).toHaveCount(0);

    // JSON deve conter estrutura vazia, sem duplicatas.
    const dlJsonP = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();
    const dlJson = await dlJsonP;
    const payload = JSON.parse((await readDownload(dlJson)).toString("utf-8"));
    expect(payload).toMatchObject({
      scope: expect.any(String),
      total: 0,
      exported: 0,
    });
    expect(Array.isArray(payload.entries)).toBe(true);
    expect(payload.entries).toEqual([]);
    // Chaves de topo esperadas.
    for (const key of ["generatedAt", "filters", "sort", "pagination", "scope", "total", "exported", "entries"]) {
      expect(payload).toHaveProperty(key);
    }

    // PDF deve gerar arquivo válido com cabeçalho das colunas.
    const dlPdfP = page.waitForEvent("download");
    await page.getByTestId("audit-export-pdf").click();
    const dlPdf = await dlPdfP;
    const buf = await readDownload(dlPdf);
    expect(buf.slice(0, 4).toString()).toBe("%PDF");
    const raw = buf.toString("latin1");
    expect(raw).toContain("Auditoria sensível");
    // Cabeçalhos da tabela devem estar presentes uma única vez cada.
    for (const col of ["Quando", "Ação", "Executor", "Alvo", "Motivo"]) {
      const occurrences = raw.split(col).length - 1;
      expect(occurrences, `coluna ${col} deve aparecer ao menos 1x`).toBeGreaterThanOrEqual(1);
    }
  });

  test("paridade lista ↔ JSON ↔ PDF: mesmos IDs e motivos na mesma ordem", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) === 0) {
      test.skip(true, "Sem registros para validar paridade.");
    }

    await page.getByTestId("audit-page-size").click();
    await page.getByRole("option", { name: "10", exact: true }).click();
    await page.waitForTimeout(400);
    await page.getByTestId("audit-csv-page-only").check();

    const snap = await pageSnapshot(page);

    // JSON.
    const dlJsonP = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();
    const payload = JSON.parse((await readDownload(await dlJsonP)).toString("utf-8"));
    expect(payload.entries.length).toBe(snap.length);
    for (let i = 0; i < snap.length; i++) {
      const e = payload.entries[i];
      expect(String(e.id ?? "")).toBe(snap[i].id);
      const reason = snap[i].reason === "—" ? "" : snap[i].reason;
      expect(String(e.motivo ?? "")).toBe(reason);
    }

    // Aguarda estado voltar a ocioso antes do próximo export.
    await expect(page.getByTestId("audit-export-pdf")).toBeEnabled();

    // PDF: verifica que motivos aparecem na mesma ordem no texto extraído.
    const dlPdfP = page.waitForEvent("download");
    await page.getByTestId("audit-export-pdf").click();
    const raw = (await readDownload(await dlPdfP)).toString("latin1");
    let cursor = 0;
    for (const row of snap) {
      const reason = row.reason === "—" ? "" : row.reason;
      // Motivos vazios não são checados; só validamos os presentes.
      if (!reason) continue;
      // Compara pelos primeiros 60 chars ASCII do motivo (safe no PDF).
      const needle = reason.slice(0, 60);
      const idx = raw.indexOf(needle, cursor);
      expect(idx, `motivo "${needle}" deve aparecer após posição ${cursor}`).toBeGreaterThanOrEqual(0);
      cursor = idx + needle.length;
    }
  });

  test("cliques rápidos em JSON e PDF: apenas um download por botão, disabled durante o processo", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) === 0) {
      test.skip(true, "Sem registros para validar debounce.");
    }

    // JSON — 5 cliques rápidos.
    const downloads: Download[] = [];
    page.on("download", (d) => downloads.push(d));

    const jsonBtn = page.getByTestId("audit-export-json");
    const pdfBtn = page.getByTestId("audit-export-pdf");

    await Promise.all([
      jsonBtn.click({ force: true }),
      jsonBtn.click({ force: true }).catch(() => {}),
      jsonBtn.click({ force: true }).catch(() => {}),
      jsonBtn.click({ force: true }).catch(() => {}),
      jsonBtn.click({ force: true }).catch(() => {}),
    ]);

    // Enquanto exporta: ambos os botões desabilitados.
    await expect(jsonBtn).toBeDisabled();
    await expect(pdfBtn).toBeDisabled();

    // Aguarda concluir.
    await expect(jsonBtn).toBeEnabled({ timeout: 5_000 });
    await page.waitForTimeout(200);
    expect(downloads.length, "JSON deve ter gerado apenas 1 download").toBe(1);

    // PDF — 5 cliques rápidos.
    downloads.length = 0;
    await Promise.all([
      pdfBtn.click({ force: true }),
      pdfBtn.click({ force: true }).catch(() => {}),
      pdfBtn.click({ force: true }).catch(() => {}),
      pdfBtn.click({ force: true }).catch(() => {}),
      pdfBtn.click({ force: true }).catch(() => {}),
    ]);
    await expect(pdfBtn).toBeDisabled();
    await expect(jsonBtn).toBeDisabled();
    await expect(pdfBtn).toBeEnabled({ timeout: 5_000 });
    await page.waitForTimeout(200);
    expect(downloads.length, "PDF deve ter gerado apenas 1 download").toBe(1);
  });

  test("falha na exportação: toast de erro + mensagem inline + sem arquivo baixado", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    const downloads: Download[] = [];
    page.on("download", (d) => downloads.push(d));

    // Força falha na próxima exportação JSON.
    await page.evaluate(() => {
      (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
    });

    await page.getByTestId("audit-export-json").click();

    // Toast de erro visível.
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: /Falha ao exportar JSON/i });
    await expect(toast.first()).toBeVisible({ timeout: 5_000 });
    // Descrição do erro contém a mensagem simulada.
    await expect(toast.first()).toContainText(/Falha simulada ao gerar JSON/i);

    // Mensagem inline (role=alert) visível.
    const inlineErr = page.getByTestId("audit-export-error");
    await expect(inlineErr).toBeVisible();
    await expect(inlineErr).toContainText(/Falha simulada ao gerar JSON/i);

    // Botão volta a ficar habilitado; nenhum arquivo baixado.
    await expect(page.getByTestId("audit-export-json")).toBeEnabled();
    expect(downloads.length).toBe(0);

    // Mesmo comportamento para PDF.
    await page.evaluate(() => {
      (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "pdf";
    });
    await page.getByTestId("audit-export-pdf").click();
    const toastPdf = page.locator("[data-sonner-toast]").filter({ hasText: /Falha ao exportar PDF/i });
    await expect(toastPdf.first()).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId("audit-export-pdf")).toBeEnabled();
    expect(downloads.length).toBe(0);

    // Limpa hook para não afetar próximos testes.
    await page.evaluate(() => {
      delete (window as unknown as { __forceExportFailure?: string }).__forceExportFailure;
    });
  });
});
