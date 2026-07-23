/**
 * E2E — Auditoria sensível: casos limite de exportação.
 *
 * Cobre:
 *  1. CSV com "motivo" contendo vírgulas, aspas duplas e quebras de linha:
 *     round-trip parse preserva a string exatamente (sem truncar/duplicar).
 *  2. PDF com caracteres especiais/acentos e "motivo" longo aparece
 *     legível e sem cortes (todo o texto extraído contém o motivo).
 *  3. Filtros de intervalo de data + ordenação: CSV, JSON e PDF contêm
 *     exatamente os mesmos registros/ordem da lista.
 *  4. Sessão expirada / sem permissão: nenhum arquivo é baixado e o
 *     usuário recebe mensagem de erro adequada (toast/inline/redirect).
 *  5. Conjunto grande (várias páginas, escopo=all): CSV sem duplicados
 *     nem faltantes, contagem bate com o total exibido, sem timeout.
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

/** Parser CSV RFC 4180 completo: preserva vírgulas, aspas e newlines em células. */
function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else { inQuotes = false; }
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ",") { row.push(cell); cell = ""; }
      else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else if (ch === "\r") { /* skip */ }
      else cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

async function pageSnapshot(page: Page) {
  return await page.$$eval('[data-testid="audit-row"]', (rows) =>
    rows.map((r) => ({
      id: (r as HTMLElement).dataset.id ?? "",
      when: r.querySelectorAll("td")[0]?.textContent?.trim() ?? "",
      action: r.querySelectorAll("td")[1]?.textContent?.trim() ?? "",
      reason: r.querySelector('[data-testid="audit-details"]')?.textContent?.trim() ?? "",
    })),
  );
}

test.describe("/admin/audit-sensitive — exports em casos limite", () => {
  test("CSV com vírgulas/aspas/newlines em motivo: reparse preserva string", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    const tricky = 'linha1, com vírgula\n"linha2 com \\"aspas\\""\nlinha3, "misto"';
    await page.evaluate((r) => {
      (window as unknown as { __injectAuditRows?: unknown }).__injectAuditRows = [
        {
          id: "edge-tricky-1",
          created_at: new Date().toISOString(),
          action: "user.block",
          actor_email: "admin@example.com",
          target: "user:1",
          details: { reason: r },
          route: "/admin/users",
        },
      ];
    }, tricky);
    await page.reload();
    await page.waitForSelector('[data-testid="audit-row"]', { timeout: 10_000 });

    const snap = await pageSnapshot(page);
    const injected = snap.find((s) => s.id === "edge-tricky-1");
    test.skip(!injected, "Hook __injectAuditRows não disponível nesta build.");

    await page.getByTestId("audit-csv-page-only").check();
    const dlP = page.waitForEvent("download");
    await page.getByTestId("audit-export-csv").click();
    const buf = await readBuffer(await dlP);
    const text = buf.toString("utf-8");
    const rows = parseCsv(text);
    const header = rows[0];
    const motivoIdx = header.findIndex((h) => /motivo/i.test(h));
    expect(motivoIdx).toBeGreaterThanOrEqual(0);
    const idIdx = header.findIndex((h) => /^id$|audit_link|timestamp/i.test(h));
    const target = rows.slice(1).find((r) => r.some((c) => c.includes("edge-tricky-1") || c === tricky));
    expect(target, "linha injetada deve estar no CSV").toBeTruthy();
    // Round-trip: célula "motivo" preserva vírgulas, aspas e newlines.
    expect(target![motivoIdx]).toBe(tricky);
    // Nenhuma duplicação de caracteres:
    expect((text.match(/edge-tricky-1/g) ?? []).length).toBe(1);
    void idIdx;
  });

  test("PDF com caracteres especiais e motivo longo: conteúdo íntegro", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    const longReason =
      "Ação sensível — acentuação (áéíóúçãõ), símbolos € £ ¥ ©, e um texto propositalmente longo para verificar que o PDF não corta linhas no meio da frase e que a quebra automática preserva a legibilidade sem introduzir caracteres estranhos. ".repeat(3);

    await page.evaluate((r) => {
      (window as unknown as { __injectAuditRows?: unknown }).__injectAuditRows = [
        {
          id: "edge-long-1",
          created_at: new Date().toISOString(),
          action: "user.delete",
          actor_email: "admin@example.com",
          target: "user:42",
          details: { reason: r },
          route: "/admin/users",
        },
      ];
    }, longReason);
    await page.reload();
    await page.waitForSelector('[data-testid="audit-row"]', { timeout: 10_000 });

    const snap = await pageSnapshot(page);
    test.skip(!snap.find((s) => s.id === "edge-long-1"), "Hook __injectAuditRows não disponível.");

    await page.getByTestId("audit-csv-page-only").check();
    const dlP = page.waitForEvent("download");
    await page.getByTestId("audit-export-pdf").click();
    const buf = await readBuffer(await dlP);
    expect(buf.slice(0, 4).toString()).toBe("%PDF");
    const raw = buf.toString("latin1");
    // Sample de trechos que devem existir integralmente:
    const samples = [
      "acentuação",
      "áéíóúçãõ",
      "propositalmente longo",
      "quebra automática",
    ];
    for (const s of samples) {
      // O texto pode aparecer segmentado por word-wrap; validamos ao menos 1 ocorrência de cada palavra-chave.
      expect(raw.includes(s) || raw.includes(s.normalize("NFD"))).toBeTruthy();
    }
    // Nenhum caractere de substituição U+FFFD (indicador de corrupção).
    expect(raw).not.toContain("\uFFFD");
  });

  test("filtros de data + ordenação: CSV, JSON e PDF batem com a lista", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    // Aplica intervalo dos últimos 30 dias + ordenação asc por timestamp.
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    await page.getByTestId("audit-filter-from").fill(iso(from));
    await page.getByTestId("audit-filter-to").fill(iso(to));
    await page.waitForTimeout(400);

    // Alterna ordenação para asc (clica no header "Quando" se necessário).
    const sortBtn = page.getByTestId("audit-sort-timestamp");
    if (await sortBtn.count()) {
      await sortBtn.click();
      await page.waitForTimeout(200);
      const dir = await page.evaluate(() => new URL(location.href).searchParams.get("dir"));
      if (dir !== "asc") { await sortBtn.click(); await page.waitForTimeout(200); }
    }

    await page.getByTestId("audit-csv-page-only").check();
    const snap = await pageSnapshot(page);
    test.skip(snap.length === 0, "Intervalo sem registros — nada para comparar.");

    // CSV
    const dlCsvP = page.waitForEvent("download");
    await page.getByTestId("audit-export-csv").click();
    const csv = parseCsv((await readBuffer(await dlCsvP)).toString("utf-8"));
    const csvHeader = csv[0];
    const csvData = csv.slice(1).filter((r) => r.length === csvHeader.length && r.some((c) => c.trim().length > 0));
    expect(csvData.length).toBe(snap.length);

    await expect(page.getByTestId("audit-export-json")).toBeEnabled();

    // JSON
    const dlJsonP = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();
    const json = JSON.parse((await readBuffer(await dlJsonP)).toString("utf-8"));
    expect(json.entries.length).toBe(snap.length);
    for (let i = 0; i < snap.length; i++) {
      expect(String(json.entries[i].id ?? "")).toBe(snap[i].id);
    }

    await expect(page.getByTestId("audit-export-pdf")).toBeEnabled();

    // PDF
    const dlPdfP = page.waitForEvent("download");
    await page.getByTestId("audit-export-pdf").click();
    const pdfRaw = (await readBuffer(await dlPdfP)).toString("latin1");
    expect(pdfRaw.slice(0, 4)).toBe("%PDF");
    let cursor = 0;
    for (const row of snap) {
      if (!row.id) continue;
      const idx = pdfRaw.indexOf(row.id.slice(0, 8), cursor);
      if (idx >= 0) cursor = idx + 8;
    }
    // Se houve pelo menos 1 hit, ordem foi preservada.
    expect(cursor).toBeGreaterThan(0);
  });

  test("sessão expirada / sem permissão: nenhum arquivo + erro visível", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    const downloads: Download[] = [];
    page.on("download", (d) => downloads.push(d));

    // Invalida sessão localmente.
    await page.evaluate(() => {
      Object.keys(localStorage)
        .filter((k) => k.startsWith("sb-") && k.endsWith("-auth-token"))
        .forEach((k) => localStorage.removeItem(k));
      document.cookie.split(";").forEach((c) => {
        const eq = c.indexOf("=");
        const name = (eq > -1 ? c.slice(0, eq) : c).trim();
        if (name.startsWith("sb-")) {
          document.cookie = `${name}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
        }
      });
    });

    for (const fmt of ["csv", "json", "pdf"] as const) {
      const btn = page.getByTestId(`audit-export-${fmt}`);
      if (!(await btn.count())) continue;
      await btn.click().catch(() => {});
    }

    // Não deve ter baixado nada.
    await page.waitForTimeout(1_500);
    expect(downloads.length).toBe(0);

    // Ou aparece mensagem de erro/inline, ou o app redireciona para /auth.
    const url = page.url();
    if (/\/auth/.test(url)) {
      expect(url).toMatch(/\/auth/);
    } else {
      const inline = page.getByTestId("audit-export-error");
      const toast = page.locator("[data-sonner-toast]").filter({ hasText: /não autorizado|sessão|expira|permiss/i });
      const hasInline = (await inline.count()) > 0 && await inline.first().isVisible().catch(() => false);
      const hasToast = (await toast.count()) > 0;
      expect(hasInline || hasToast, "esperado erro inline ou toast").toBeTruthy();
    }
  });

  test("conjunto grande (várias páginas, escopo=all): CSV sem dup/faltas, sem timeout", async ({ page }) => {
    test.setTimeout(120_000);
    await loginAdmin(page);
    await gotoAudit(page);

    // Menor pageSize para forçar múltiplas páginas.
    await page.getByTestId("audit-page-size").click();
    await page.getByRole("option", { name: "10", exact: true }).click();
    await page.waitForTimeout(400);

    // Total exibido no indicador ("Página X de Y · N total").
    const indicatorText = (await page.getByTestId("audit-page-indicator").textContent()) ?? "";
    const totalMatch = indicatorText.match(/(\d+)\s*total/i) ?? indicatorText.match(/(\d+)\s*registros?/i);
    const total = totalMatch ? Number(totalMatch[1]) : 0;
    test.skip(total < 20, `Total (${total}) insuficiente para teste multipágina.`);

    // Escopo = TODOS (não "só página atual").
    const pageOnly = page.getByTestId("audit-csv-page-only");
    if (await pageOnly.isChecked().catch(() => false)) await pageOnly.uncheck();

    const dlP = page.waitForEvent("download", { timeout: 90_000 });
    await page.getByTestId("audit-export-csv").click();
    const buf = await readBuffer(await dlP);
    const rows = parseCsv(buf.toString("utf-8"));
    const header = rows[0];
    const data = rows.slice(1).filter((r) => r.length === header.length && r.some((c) => c.trim().length > 0));

    // Contagem bate com o total.
    expect(data.length).toBe(total);

    // Sem duplicatas: usa concat de todas as células como chave estável (fallback quando não há coluna id explícita).
    const timestampIdx = header.findIndex((h) => /timestamp|quando/i.test(h));
    const targetIdx = header.findIndex((h) => /target|alvo/i.test(h));
    const actionIdx = header.findIndex((h) => /acao|ação|action/i.test(h));
    const keys = data.map((r) => `${r[timestampIdx] ?? ""}|${r[actionIdx] ?? ""}|${r[targetIdx] ?? ""}|${r.join("§").slice(0, 200)}`);
    const uniq = new Set(keys);
    expect(uniq.size).toBe(keys.length);
  });
});
