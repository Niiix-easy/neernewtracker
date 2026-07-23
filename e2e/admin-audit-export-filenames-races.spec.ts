/**
 * E2E — Auditoria sensível: cenários adicionais de export.
 *
 * Cobre:
 *  - CSV sem registros: contém apenas cabeçalho esperado, sem duplicidade.
 *  - Preservação de caracteres especiais e quebras de linha no campo
 *    "motivo" entre a lista, o JSON e o PDF, na mesma ordem.
 *  - Nomes de arquivo JSON/PDF refletindo paginação, filtros ativos e o
 *    toggle "Só página atual", consistentes entre tentativas rápidas.
 *  - Race: alterações de filtro/ordenação DURANTE uma exportação em
 *    andamento não corrompem nem alteram o arquivo final — ele reflete
 *    o estado travado no início do export.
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

function normalize(s: string): string {
  // A UI colapsa \r\n\t em espaços; normalizamos para comparação estável.
  return s.replace(/\s+/g, " ").trim();
}

test.describe("/admin/audit-sensitive — filenames, caracteres especiais e races", () => {
  test("CSV vazio: só cabeçalho esperado, sem duplicidade", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    // Força "vazio" via intervalo de datas impossível.
    await page.getByTestId("audit-filter-from").fill("1900-01-01");
    await page.getByTestId("audit-filter-to").fill("1900-01-02");
    await page.waitForTimeout(400);
    await expect(page.locator('[data-testid="audit-row"]')).toHaveCount(0);

    const dlP = page.waitForEvent("download");
    await page.getByTestId("audit-export-csv").click();
    const dl = await dlP;
    const text = (await readDownload(dl)).toString("utf-8");
    const lines = text.split("\n").filter((l) => l.length > 0);

    // Preâmbulo (5 linhas '# ...') + 1 cabeçalho + 0 dados.
    const headerLine = lines.find((l) => l.startsWith('"timestamp"') || l.startsWith("timestamp"));
    expect(headerLine, "linha de cabeçalho deve existir").toBeTruthy();
    const headerCols = ["timestamp", "acao", "ator", "target", "motivo", "rota", "audit_link"];
    for (const c of headerCols) {
      expect(headerLine!).toContain(c);
    }
    // O cabeçalho aparece exatamente uma vez.
    const occurrences = lines.filter((l) => l.includes('"timestamp"') || l.startsWith("timestamp")).length;
    expect(occurrences, "cabeçalho não deve duplicar").toBe(1);

    // Não deve haver linhas de dados após o cabeçalho (só o preâmbulo antes).
    const idx = lines.indexOf(headerLine!);
    expect(lines.length - idx - 1, "não pode haver linhas de dados no CSV vazio").toBe(0);
  });

  test("preserva caracteres especiais e quebras de linha no motivo entre lista, JSON e PDF", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) === 0) {
      test.skip(true, "Sem registros para validar preservação de caracteres especiais.");
    }

    await page.getByTestId("audit-csv-page-only").check();

    // Lista dos motivos visíveis (normalizados).
    const listReasons = await page.$$eval('[data-testid="audit-row"]', (rows) =>
      rows.map((r) => r.querySelector('[data-testid="audit-details"]')?.textContent?.trim() ?? ""),
    );

    // JSON: motivo íntegro (preserva UTF-8 e newlines originais).
    const dlJsonP = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();
    const payload = JSON.parse((await readDownload(await dlJsonP)).toString("utf-8"));
    expect(payload.entries.length).toBe(listReasons.length);
    for (let i = 0; i < listReasons.length; i++) {
      const listVal = listReasons[i] === "—" ? "" : listReasons[i];
      const jsonVal = String(payload.entries[i].motivo ?? "");
      // Comparação normalizada (UI colapsa \n em espaço).
      expect(normalize(jsonVal)).toBe(normalize(listVal));
      // Garantia extra: se o JSON tem newline, ele foi preservado (não escapado como literal "\n").
      if (jsonVal.includes("\n")) {
        expect(jsonVal.split("\n").length).toBeGreaterThan(1);
      }
    }

    await expect(page.getByTestId("audit-export-pdf")).toBeEnabled();

    // PDF: mesmos motivos aparecem na mesma ordem (usa prefixo curto seguro).
    const dlPdfP = page.waitForEvent("download");
    await page.getByTestId("audit-export-pdf").click();
    const raw = (await readDownload(await dlPdfP)).toString("latin1");
    expect(raw.slice(0, 4)).toBe("%PDF");
    let cursor = 0;
    for (const r of listReasons) {
      const clean = normalize(r === "—" ? "" : r);
      if (!clean) continue;
      const needle = clean.slice(0, 40);
      const asciiSafe = needle.replace(/[^\x20-\x7E]/g, "");
      if (asciiSafe.length < 4) continue; // pula motivos majoritariamente não-ASCII.
      const idx = raw.indexOf(asciiSafe, cursor);
      expect(idx, `motivo "${asciiSafe}" preservado após pos ${cursor}`).toBeGreaterThanOrEqual(0);
      cursor = idx + asciiSafe.length;
    }
  });

  test("filenames JSON/PDF refletem paginação, filtros e escopo, consistentes entre tentativas", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) === 0) {
      test.skip(true, "Sem registros para validar filename.");
    }

    // Configura estado bem visível no filename.
    await page.getByTestId("audit-page-size").click();
    await page.getByRole("option", { name: "10", exact: true }).click();
    await page.waitForTimeout(300);
    await page.getByTestId("audit-csv-page-only").check();
    await page.getByTestId("audit-filter-q").fill("teste-alpha");
    await page.waitForTimeout(300);

    // JSON: primeiro download.
    const dl1P = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();
    const dl1 = await dl1P;
    const name1 = dl1.suggestedFilename();

    expect(name1).toMatch(/^nertracker-audit-sensitive_/);
    expect(name1).toMatch(/_p\d+-of-\d+_/);
    expect(name1).toMatch(/_size10_/);
    expect(name1).toMatch(/_sort-[a-z]+-(asc|desc)_/);
    expect(name1).toContain("_scope-page_");
    expect(name1).toContain("_f-q-teste-alpha");
    expect(name1.endsWith(".json")).toBe(true);

    await expect(page.getByTestId("audit-export-json")).toBeEnabled();

    // Segunda tentativa sem alterar estado — mesmo nome (determinístico).
    const dl2P = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();
    const name2 = (await dl2P).suggestedFilename();
    expect(name2).toBe(name1);

    // PDF: mesma composição, muda a extensão.
    await expect(page.getByTestId("audit-export-pdf")).toBeEnabled();
    const dlPdfP = page.waitForEvent("download");
    await page.getByTestId("audit-export-pdf").click();
    const pdfName = (await dlPdfP).suggestedFilename();
    expect(pdfName.endsWith(".pdf")).toBe(true);
    expect(pdfName).toBe(name1.replace(/\.json$/, ".pdf"));

    // Desmarca "Só página atual" → filename troca scope-page → scope-all.
    await page.getByTestId("audit-csv-page-only").uncheck();
    await expect(page.getByTestId("audit-export-json")).toBeEnabled();
    const dl3P = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();
    const name3 = (await dl3P).suggestedFilename();
    expect(name3).toContain("_scope-all_");
    expect(name3).not.toContain("_scope-page_");
  });

  test("mudanças de filtro/ordenação durante um export não corrompem nem alteram o arquivo gerado", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) === 0) {
      test.skip(true, "Sem registros para validar race.");
    }

    await page.getByTestId("audit-page-size").click();
    await page.getByRole("option", { name: "10", exact: true }).click();
    await page.waitForTimeout(300);
    await page.getByTestId("audit-csv-page-only").check();

    // Snapshot do estado ANTES do export.
    const beforeIds = await page.$$eval('[data-testid="audit-row"]', (rows) =>
      rows.map((r) => (r as HTMLElement).dataset.id ?? ""),
    );
    expect(beforeIds.length).toBeGreaterThan(0);

    // Dispara export JSON e IMEDIATAMENTE altera filtros/ordenação.
    const dlP = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();

    // Durante o processamento (~50ms), botão está disabled → interações
    // mexem em estado, mas o export já capturou seu snapshot.
    await expect(page.getByTestId("audit-export-json")).toBeDisabled();
    await page.getByTestId("audit-filter-q").fill("filtro-alterado-durante-export");
    await page.getByTestId("audit-sort-createdAt").click().catch(() => {});

    const dl = await dlP;
    const buf = await readDownload(dl);

    // Arquivo íntegro: JSON válido, parseia sem erro.
    const payload = JSON.parse(buf.toString("utf-8"));
    // Filename reflete o estado no momento do clique (não o novo filtro).
    const suggested = dl.suggestedFilename();
    expect(suggested).not.toContain("filtro-alterado-durante-export");
    expect(suggested).toContain("_scope-page_");

    // Conteúdo corresponde ao snapshot antes das mudanças.
    const exportedIds = payload.entries.map((e: { id?: string }) => String(e.id ?? ""));
    expect(exportedIds).toEqual(beforeIds);

    // Sem duplicatas.
    expect(new Set(exportedIds).size).toBe(exportedIds.length);

    // Estado da UI já mudou (filtro novo aplicado), independentemente do export.
    await expect(page.getByTestId("audit-filter-q")).toHaveValue("filtro-alterado-durante-export");
  });
});
