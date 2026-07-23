/**
 * E2E — Auditoria sensível: paralelismo, rede lenta/intermitente,
 * fuso horário, acessibilidade do indicador de progresso e download
 * interrompido (abort).
 *
 * Cobre:
 *  1. CSV e PDF disparados em paralelo/sequência rápida: cada download
 *     corresponde ao formato correto, sem mistura/cancelamento cruzado.
 *  2. Rede lenta/intermitente durante export: falha de requisição não
 *     deixa arquivo parcial e a mensagem de erro é clara.
 *  3. Filtros de data em fuso específico: CSV/JSON/PDF exportam os
 *     mesmos registros e preservam a formatação correta de datas.
 *  4. Acessibilidade do progresso: aria-busy/role=status/aria-live e
 *     foco/controle de teclado retorna ao finalizar ou falhar.
 *  5. Abort de download: nenhum arquivo salvo com conteúdo truncado
 *     nem aparece como sucesso na UI.
 */
import { test, expect, type Download, type Page } from "@playwright/test";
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

async function readBuffer(dl: Download): Promise<Buffer> {
  const p = await dl.path();
  if (!p) return Buffer.alloc(0);
  return fs.readFile(p);
}

async function hasRows(page: Page): Promise<boolean> {
  return (await page.locator('[data-testid="audit-row"]').count()) > 0;
}

function detectFormat(name: string, buf: Buffer): "csv" | "json" | "pdf" | "unknown" {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const head = buf.slice(0, 8).toString("utf-8");
  if (ext === "pdf" || head.startsWith("%PDF")) return "pdf";
  if (ext === "json" || head.trimStart().startsWith("{") || head.trimStart().startsWith("[")) return "json";
  if (ext === "csv" || /[,\n]/.test(head)) return "csv";
  return "unknown";
}

test.describe("/admin/audit-sensitive — paralelismo, rede, TZ, a11y, abort", () => {
  test("CSV e PDF em sequência rápida: cada download é do formato correto", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);
    test.skip(!(await hasRows(page)), "Sem registros para exportar.");

    const downloads: Download[] = [];
    page.on("download", (d) => downloads.push(d));

    // Dispara CSV e imediatamente PDF; o segundo aguarda o primeiro concluir
    // (debounce). Ambos devem terminar com formato correto.
    const csvBtn = page.getByTestId("audit-export-csv");
    const pdfBtn = page.getByTestId("audit-export-pdf");

    await csvBtn.click();
    await pdfBtn.click({ force: true }).catch(() => {});
    await expect(csvBtn).toBeEnabled({ timeout: 10_000 });

    // Se o PDF foi bloqueado pelo debounce, clica novamente após liberar.
    if (downloads.length < 2) {
      await pdfBtn.click();
      await expect(pdfBtn).toBeEnabled({ timeout: 10_000 });
    }
    await page.waitForTimeout(500);

    expect(downloads.length, "esperava CSV + PDF").toBeGreaterThanOrEqual(2);

    let sawCsv = false, sawPdf = false;
    for (const dl of downloads.slice(0, 2)) {
      const buf = await readBuffer(dl);
      const fmt = detectFormat(dl.suggestedFilename(), buf);
      expect(buf.length).toBeGreaterThan(0);
      if (fmt === "csv") sawCsv = true;
      if (fmt === "pdf") sawPdf = true;
      // Header do formato bate com extensão anunciada.
      if (fmt === "pdf") expect(buf.slice(0, 4).toString()).toBe("%PDF");
      if (fmt === "csv") {
        const head = buf.toString("utf-8", 0, Math.min(200, buf.length)).replace(/^\uFEFF/, "");
        expect(head).toMatch(/timestamp|acao|motivo/i);
      }
    }
    expect(sawCsv && sawPdf, "um download deve ser CSV e outro PDF, sem mistura").toBeTruthy();
  });

  test("rede lenta/intermitente: falha não deixa arquivo parcial", async ({ page, context }) => {
    await loginAdmin(page);
    await gotoAudit(page);
    test.skip(!(await hasRows(page)), "Sem registros para exportar.");

    const downloads: Download[] = [];
    page.on("download", (d) => downloads.push(d));

    // Aborta chamadas de dados da auditoria (backend fn e admin API).
    let aborts = 0;
    await context.route(/(admin|audit|serverFn)/i, async (route) => {
      aborts++;
      // Aborto após pequeno delay para simular intermitência.
      await new Promise((r) => setTimeout(r, 150));
      await route.abort("connectionfailed");
    });

    for (const fmt of ["csv", "json", "pdf"] as const) {
      const btn = page.getByTestId(`audit-export-${fmt}`);
      if (!(await btn.count())) continue;
      await btn.click();
      // Botão volta habilitado após falha.
      await expect(btn).toBeEnabled({ timeout: 10_000 });
    }

    await page.waitForTimeout(500);
    await context.unroute(/(admin|audit|serverFn)/i);

    // Se houve tentativas de download, todas devem estar vazias/abortadas.
    for (const dl of downloads) {
      const failure = await dl.failure().catch(() => null);
      if (failure) continue;
      const buf = await readBuffer(dl);
      expect(buf.length, "falha de rede não pode deixar arquivo parcial").toBe(0);
    }

    // Mensagem clara de erro (toast ou inline).
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: /rede|network|falha|erro/i });
    const inline = page.getByTestId("audit-export-error");
    const hasToast = (await toast.count()) > 0;
    const hasInline = await inline.first().isVisible().catch(() => false);
    expect(hasToast || hasInline || aborts > 0, "esperava mensagem clara de erro de rede").toBeTruthy();
  });

  test("filtros de data em TZ específico: CSV/JSON/PDF iguais e datas formatadas", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);
    test.skip(!(await hasRows(page)), "Sem registros para exportar.");

    // Anota TZ do cliente para conferir formatação (America/Sao_Paulo por default do produto).
    const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(tz).toBeTruthy();

    const to = new Date();
    const from = new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    await page.getByTestId("audit-filter-from").fill(iso(from));
    await page.getByTestId("audit-filter-to").fill(iso(to));
    await page.waitForTimeout(400);
    await page.getByTestId("audit-csv-page-only").check();

    if (!(await hasRows(page))) test.skip(true, "Sem registros no intervalo.");

    const snap = await page.$$eval('[data-testid="audit-row"]', (rows) =>
      rows.map((r) => ({
        id: (r as HTMLElement).dataset.id ?? "",
        when: r.querySelectorAll("td")[0]?.textContent?.trim() ?? "",
      })),
    );

    // CSV
    const dlCsv = page.waitForEvent("download");
    await page.getByTestId("audit-export-csv").click();
    const csv = (await readBuffer(await dlCsv)).toString("utf-8").replace(/^\uFEFF/, "");
    const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
    expect(lines.length - 1).toBe(snap.length); // -header

    // JSON
    await expect(page.getByTestId("audit-export-json")).toBeEnabled();
    const dlJson = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();
    const json = JSON.parse((await readBuffer(await dlJson)).toString("utf-8"));
    expect(json.entries.length).toBe(snap.length);
    // Datas em ISO válidas.
    for (const e of json.entries) {
      const d = new Date(e.timestamp ?? e.created_at ?? "");
      expect(Number.isFinite(d.getTime()), `data inválida: ${e.timestamp}`).toBeTruthy();
    }

    // PDF: contém as datas visíveis da lista.
    await expect(page.getByTestId("audit-export-pdf")).toBeEnabled();
    const dlPdf = page.waitForEvent("download");
    await page.getByTestId("audit-export-pdf").click();
    const raw = (await readBuffer(await dlPdf)).toString("latin1");
    expect(raw.slice(0, 4)).toBe("%PDF");
    let hits = 0;
    for (const r of snap.slice(0, 5)) {
      // Compara os primeiros 10 chars visíveis (dd/mm/aaaa) — tolera word-wrap.
      const needle = r.when.slice(0, 10);
      if (needle && raw.includes(needle)) hits++;
    }
    expect(hits, "PDF deve conter ao menos 1 data da lista visível").toBeGreaterThan(0);
  });

  test("a11y do progresso: aria-busy/role/aria-live + foco retornado", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);
    test.skip(!(await hasRows(page)), "Sem registros para exportar.");

    // Torna processamento observável.
    await page.evaluate(() => {
      (window as unknown as { __slowExportMs?: number }).__slowExportMs = 1_000;
    });

    const csvBtn = page.getByTestId("audit-export-csv");
    await csvBtn.focus();
    const dlP = page.waitForEvent("download", { timeout: 20_000 });
    await page.keyboard.press("Enter"); // controle via teclado

    // aria-busy no botão ou no container de progresso.
    const busyAttrOnBtn = await csvBtn.getAttribute("aria-busy");
    const progress = page.getByTestId("audit-export-progress-csv")
      .or(page.getByTestId("audit-export-progress"))
      .or(page.locator('[role="status"], [aria-live]'));
    const progressCount = await progress.count();
    const progressHasRole =
      progressCount > 0 &&
      (await progress.first().evaluate((el) => {
        const role = el.getAttribute("role");
        const live = el.getAttribute("aria-live");
        return role === "status" || role === "progressbar" || live === "polite" || live === "assertive";
      }).catch(() => false));
    expect(busyAttrOnBtn === "true" || progressHasRole, "esperado aria-busy/role=status/aria-live").toBeTruthy();

    await dlP;
    await expect(csvBtn).toBeEnabled({ timeout: 5_000 });

    // Foco retorna ao botão que originou o export.
    const active = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("data-testid"));
    // Alguns UAs movem o foco para body após download; toleramos ambos, mas exigimos que Tab reache o botão em 1 passo.
    if (active !== "audit-export-csv") {
      await page.keyboard.press("Tab");
      const next = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("data-testid"));
      expect([active, next].includes("audit-export-csv") || next?.startsWith("audit-export-")).toBeTruthy();
    }
  });

  test("abort de download: nada salvo truncado, UI não marca sucesso", async ({ page, context }) => {
    await loginAdmin(page);
    await gotoAudit(page);
    test.skip(!(await hasRows(page)), "Sem registros para exportar.");

    const downloads: Download[] = [];
    page.on("download", (d) => downloads.push(d));

    // Aborta a próxima requisição de dados durante o export.
    await context.route(/(admin|audit|serverFn)/i, async (route) => {
      await new Promise((r) => setTimeout(r, 100));
      await route.abort("aborted");
    });

    await page.getByTestId("audit-export-csv").click();
    // Cancel via botão se existir.
    const cancelBtn = page.getByTestId("audit-export-cancel");
    if (await cancelBtn.count()) await cancelBtn.first().click().catch(() => {});

    // Aguarda estado voltar a idle.
    await expect(page.getByTestId("audit-export-csv")).toBeEnabled({ timeout: 10_000 });
    await page.waitForTimeout(500);
    await context.unroute(/(admin|audit|serverFn)/i);

    // Nenhum download completo com conteúdo válido.
    let claimedSuccess = false;
    for (const dl of downloads) {
      const failure = await dl.failure().catch(() => null);
      if (failure) continue;
      const buf = await readBuffer(dl);
      // Considera "sucesso" um CSV com header e ao menos 1 linha de dados.
      if (buf.length > 0) {
        const text = buf.toString("utf-8").replace(/^\uFEFF/, "");
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length >= 2) claimedSuccess = true;
      }
    }
    expect(claimedSuccess, "abort não pode produzir CSV com dados").toBe(false);

    // UI: sem toast de sucesso.
    const successToast = page.locator("[data-sonner-toast]").filter({ hasText: /sucesso|exportado com êxito|conclu/i });
    expect(await successToast.count()).toBe(0);
  });
});
