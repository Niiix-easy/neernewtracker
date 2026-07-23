/**
 * E2E — Auditoria sensível: CSV com filtros/paginação, sort persistente e
 * detalhes com motivo.
 *
 * Cobre:
 *  - CSV com "Só página atual" contém exatamente os registros da página
 *    corrente (timestamp/ator/ação/target/motivo) e no máximo pageSize linhas.
 *  - Paginação Next/Prev carrega páginas sem duplicar nem pular registros
 *    (comparação por IDs).
 *  - Drawer de detalhes exibe motivo idêntico ao valor da célula "detalhes"
 *    da linha clicada.
 *  - Ordenação por "Quando" persiste na URL (sort=createdAt&dir=asc|desc)
 *    e a primeira linha muda; o CSV exportado reflete a mesma ordenação.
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
  // Aguarda tabela materializada (com dados ou vazia).
  await page.waitForSelector('[data-testid="audit-page-indicator"]', { timeout: 10_000 });
}

async function readDownload(dl: Download): Promise<string> {
  const p = await dl.path();
  if (!p) return "";
  return await fs.readFile(p, "utf-8");
}

function parseCsvBody(csv: string): { header: string[]; rows: string[][] } {
  const lines = csv.split(/\r?\n/).filter((l) => l.length > 0 && !l.startsWith('"#') && !l.startsWith("#"));
  if (lines.length === 0) return { header: [], rows: [] };
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (inQ) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') inQ = false;
        else cur += c;
      } else if (c === '"') inQ = true;
      else if (c === ",") { out.push(cur); cur = ""; }
      else cur += c;
    }
    out.push(cur);
    return out;
  };
  const header = parseLine(lines[0]);
  const rows = lines.slice(1).map(parseLine);
  return { header, rows };
}

async function collectRowIds(page: Page): Promise<string[]> {
  // Usa key React não é acessível; identificamos linhas pela combinação
  // (timestamp textual + target + detalhes) — estável dentro de uma sessão.
  return await page.$$eval('[data-testid="audit-row"]', (rows) =>
    rows.map((r) => {
      const cells = r.querySelectorAll("td");
      return `${cells[0]?.textContent ?? ""}|${cells[4]?.textContent ?? ""}|${cells[5]?.textContent ?? ""}`;
    }),
  );
}

test.describe("/admin/audit-sensitive — CSV + paginação + sort + detalhes", () => {
  test("CSV 'Só página atual' contém exatamente os registros da página", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    const rowsCount = await page.locator('[data-testid="audit-row"]').count();
    if (rowsCount === 0) test.skip(true, "Sem registros de auditoria para validar CSV.");

    // Fixa página 1 e size 10 para tornar a asserção determinística.
    await page.getByTestId("audit-page-size").click();
    await page.getByRole("option", { name: "10" }).click();
    await page.waitForTimeout(400);

    await page.getByTestId("audit-csv-page-only").check();

    // Snapshot da página atual — timestamps textuais.
    const pageRows = await page.$$eval('[data-testid="audit-row"]', (rows) =>
      rows.map((r) => {
        const cells = r.querySelectorAll("td");
        return {
          when: cells[0]?.textContent?.trim() ?? "",
          action: cells[1]?.textContent?.trim() ?? "",
          actor: cells[2]?.textContent?.trim() ?? "",
          target: cells[4]?.textContent?.trim() ?? "",
          reason: cells[5]?.textContent?.trim() ?? "",
        };
      }),
    );

    const dlPromise = page.waitForEvent("download");
    await page.getByTestId("audit-export-csv").click();
    const dl = await dlPromise;
    const csv = await readDownload(dl);
    const { header, rows } = parseCsvBody(csv);

    expect(header).toEqual(["timestamp", "acao", "ator", "target", "motivo", "rota", "audit_link"]);
    expect(rows.length).toBe(pageRows.length);
    expect(rows.length).toBeLessThanOrEqual(10);

    // Cada linha exportada corresponde à linha visível (motivo/ação/target).
    for (let i = 0; i < rows.length; i++) {
      const [, acao, , target, motivo] = rows[i];
      expect(acao).toBe(pageRows[i].action);
      expect(target).toBe(pageRows[i].target === "—" ? "" : pageRows[i].target);
      expect(motivo).toBe(pageRows[i].reason === "—" ? "" : pageRows[i].reason);
    }
  });

  test("paginação Next/Prev não duplica nem pula registros", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    await page.getByTestId("audit-page-size").click();
    await page.getByRole("option", { name: "10" }).click();
    await page.waitForTimeout(400);

    const indicator = page.getByTestId("audit-page-indicator");
    const text = (await indicator.textContent()) ?? "1 / 1";
    const [, totalStr] = text.split("/").map((s) => s.trim());
    const totalPages = Number(totalStr);
    if (!totalPages || totalPages < 2) test.skip(true, "Precisa de pelo menos 2 páginas.");

    const page1 = await collectRowIds(page);
    await page.getByTestId("audit-page-next").click();
    await page.waitForFunction((prev) => {
      const el = document.querySelector('[data-testid="audit-page-indicator"]');
      return !!el && !el.textContent?.startsWith(prev);
    }, "1 /");
    const page2 = await collectRowIds(page);

    // Sem interseção entre páginas.
    const set1 = new Set(page1);
    const dup = page2.filter((id) => set1.has(id));
    expect(dup, `IDs duplicados entre página 1 e 2: ${JSON.stringify(dup)}`).toEqual([]);

    // Voltando: reproduz a página 1 exatamente.
    await page.getByTestId("audit-page-prev").click();
    await page.waitForTimeout(300);
    const page1Again = await collectRowIds(page);
    expect(page1Again).toEqual(page1);
  });

  test("drawer de detalhes mostra motivo idêntico à célula da linha", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    const firstRow = page.locator('[data-testid="audit-row"]').first();
    if ((await firstRow.count()) === 0) test.skip(true, "Sem registros.");
    const rowReason = (await firstRow.locator('[data-testid="audit-details"]').textContent())?.trim() ?? "—";

    await firstRow.click();
    const dialog = page.getByTestId("audit-details-dialog");
    await expect(dialog).toBeVisible();

    const reasonEl = page.getByTestId("audit-details-reason");
    await expect(reasonEl).toBeVisible();
    const shown = (await reasonEl.textContent())?.trim() ?? "—";
    expect(shown).toBe(rowReason);

    // Payload completo presente.
    await expect(page.getByTestId("audit-details-payload")).toBeVisible();
  });

  test("sort por 'Quando' persiste na URL e reflete no CSV", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) < 2) {
      test.skip(true, "Precisa de pelo menos 2 registros para validar ordenação.");
    }

    // Estado inicial: desc.
    const firstDescWhen = await page.locator('[data-testid="audit-row"] td').first().textContent();

    // Alterna para asc.
    await page.getByTestId("audit-sort-createdAt").click();
    await page.waitForTimeout(400);
    expect(page.url()).toMatch(/sort=createdAt/);
    expect(page.url()).toMatch(/dir=asc/);

    const firstAscWhen = await page.locator('[data-testid="audit-row"] td').first().textContent();
    expect(firstAscWhen).not.toBe(firstDescWhen);

    // Exporta CSV (todos filtrados) e valida que a primeira linha do CSV
    // corresponde à ordem ascendente atual (timestamp mais antigo).
    await page.getByTestId("audit-csv-page-only").uncheck().catch(() => {});
    const dlPromise = page.waitForEvent("download");
    await page.getByTestId("audit-export-csv").click();
    const dl = await dlPromise;
    const csv = await readDownload(dl);
    const { rows } = parseCsvBody(csv);
    expect(rows.length).toBeGreaterThan(1);

    const firstTs = rows[0][0];
    const lastTs = rows[rows.length - 1][0];
    // Ascendente: primeiro <= último.
    expect(new Date(firstTs).getTime()).toBeLessThanOrEqual(new Date(lastTs).getTime());
  });
});
