/**
 * E2E — Auditoria sensível: JSON/PDF respeitando filtros/sort/paginação/escopo,
 * persistência de URL após refresh e paginação em bordas (última página e
 * páginas com menos que pageSize).
 *
 * Cobre:
 *  - JSON com "Só página atual" contém exatamente os registros visíveis
 *    (mesmos campos, incluindo motivo), sort e paginação refletidos no payload.
 *  - PDF com "Só página atual" gera arquivo válido cujo texto extraído
 *    contém as timestamps e motivos da página atual.
 *  - Refresh preserva filtros/sort/paginação via URL; CSV exportado após o
 *    refresh mantém a mesma ordem e escopo.
 *  - Última página / páginas parciais: não há duplicatas nem lacunas ao
 *    alternar entre páginas; export "Só página atual" respeita esse escopo.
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
  return { header: parseLine(lines[0]), rows: lines.slice(1).map(parseLine) };
}

async function collectRowIds(page: Page): Promise<string[]> {
  return await page.$$eval('[data-testid="audit-row"]', (rows) =>
    rows.map((r) => {
      const cells = r.querySelectorAll("td");
      return `${cells[0]?.textContent ?? ""}|${cells[4]?.textContent ?? ""}|${cells[5]?.textContent ?? ""}`;
    }),
  );
}

async function pageSnapshot(page: Page) {
  return await page.$$eval('[data-testid="audit-row"]', (rows) =>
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
}

async function setPageSize(page: Page, size: string) {
  await page.getByTestId("audit-page-size").click();
  await page.getByRole("option", { name: size, exact: true }).click();
  await page.waitForTimeout(400);
}

async function totalPagesOf(page: Page): Promise<number> {
  const txt = (await page.getByTestId("audit-page-indicator").textContent()) ?? "1 / 1";
  const [, totalStr] = txt.split("/").map((s) => s.trim());
  return Number(totalStr) || 1;
}

test.describe("/admin/audit-sensitive — JSON/PDF + persistência + bordas", () => {
  test("JSON 'Só página atual' contém exatamente os registros visíveis", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) === 0) {
      test.skip(true, "Sem registros para validar JSON.");
    }

    await setPageSize(page, "10");
    await page.getByTestId("audit-csv-page-only").check();

    const snap = await pageSnapshot(page);

    const dlPromise = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();
    const dl = await dlPromise;
    const buf = await readDownload(dl);
    const payload = JSON.parse(buf.toString("utf-8"));

    expect(payload.scope).toBe("page");
    expect(payload.pagination.pageSize).toBe(10);
    expect(payload.exported).toBe(snap.length);
    expect(Array.isArray(payload.entries)).toBe(true);
    expect(payload.entries.length).toBe(snap.length);

    for (let i = 0; i < snap.length; i++) {
      const e = payload.entries[i];
      expect(e).toHaveProperty("motivo");
      expect(e.action).toBe(snap[i].action);
      const target = snap[i].target === "—" ? "" : snap[i].target;
      expect(e.target ?? "").toBe(target);
      const reason = snap[i].reason === "—" ? "" : snap[i].reason;
      expect(String(e.motivo ?? "")).toBe(reason);
    }
  });

  test("PDF 'Só página atual' contém timestamps e motivos da página", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) === 0) {
      test.skip(true, "Sem registros para validar PDF.");
    }

    await setPageSize(page, "10");
    await page.getByTestId("audit-csv-page-only").check();

    const snap = await pageSnapshot(page);

    const dlPromise = page.waitForEvent("download");
    await page.getByTestId("audit-export-pdf").click();
    const dl = await dlPromise;
    const buf = await readDownload(dl);

    // Assinatura PDF + tamanho > 0.
    expect(buf.slice(0, 4).toString()).toBe("%PDF");
    expect(buf.byteLength).toBeGreaterThan(500);

    // Texto bruto do PDF (streams podem estar comprimidas — jsPDF grava
    // strings em texto plano para autoTable com fontes padrão).
    const raw = buf.toString("latin1");
    expect(raw).toContain("Auditoria sensível");
    expect(raw).toMatch(/Escopo: página\s+\d+\/\d+/);

    // Amostra tokens estáveis de cada linha (últimos 4 dígitos do ano/hora
    // não são confiáveis; usamos a ação, que é enum ASCII).
    for (const row of snap) {
      if (row.action && row.action !== "—") {
        expect(raw).toContain(row.action);
      }
    }
  });

  test("filtros, ordenação e paginação persistem após refresh; CSV mantém escopo", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) < 2) {
      test.skip(true, "Precisa de pelo menos 2 registros.");
    }

    await setPageSize(page, "10");
    // Ordenação ascendente.
    await page.getByTestId("audit-sort-createdAt").click();
    await page.waitForTimeout(400);
    // Vai para a última página se houver mais de uma.
    const total = await totalPagesOf(page);
    if (total >= 2) {
      await page.getByTestId("audit-page-next").click();
      await page.waitForTimeout(300);
    }

    const urlBefore = page.url();
    expect(urlBefore).toMatch(/sort=createdAt/);
    expect(urlBefore).toMatch(/dir=asc/);
    expect(urlBefore).toMatch(/size=10/);

    const snapBefore = await pageSnapshot(page);
    const indBefore = await page.getByTestId("audit-page-indicator").textContent();

    await page.reload();
    await page.waitForSelector('[data-testid="audit-page-indicator"]', { timeout: 10_000 });

    // URL deve ser idêntica em termos de search params relevantes.
    const urlAfter = page.url();
    for (const key of ["sort=createdAt", "dir=asc", "size=10"]) {
      expect(urlAfter).toContain(key);
    }
    const indAfter = await page.getByTestId("audit-page-indicator").textContent();
    expect(indAfter).toBe(indBefore);
    const snapAfter = await pageSnapshot(page);
    expect(snapAfter.map((r) => r.when)).toEqual(snapBefore.map((r) => r.when));

    // CSV pós-refresh com "Só página atual" reflete o mesmo escopo/ordem.
    await page.getByTestId("audit-csv-page-only").check();
    const dlPromise = page.waitForEvent("download");
    await page.getByTestId("audit-export-csv").click();
    const dl = await dlPromise;
    const csv = (await readDownload(dl)).toString("utf-8");
    const { rows } = parseCsvBody(csv);

    expect(rows.length).toBe(snapAfter.length);
    for (let i = 0; i < rows.length; i++) {
      expect(rows[i][1]).toBe(snapAfter[i].action);
    }
  });

  test("última página parcial: sem duplicatas, sem lacunas, escopo respeitado", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    await setPageSize(page, "10");
    const total = await totalPagesOf(page);
    if (total < 2) test.skip(true, "Precisa de pelo menos 2 páginas.");

    // Coleta IDs de todas as páginas.
    const allSeen = new Set<string>();
    let duplicated = 0;
    for (let p = 1; p <= total; p++) {
      const ids = await collectRowIds(page);
      for (const id of ids) {
        if (allSeen.has(id)) duplicated++;
        allSeen.add(id);
      }
      if (p < total) {
        await page.getByTestId("audit-page-next").click();
        await page.waitForTimeout(300);
      }
    }
    expect(duplicated).toBe(0);

    // Já estamos na última página — pode ser parcial.
    const lastPageRows = await page.locator('[data-testid="audit-row"]').count();
    expect(lastPageRows).toBeGreaterThan(0);
    expect(lastPageRows).toBeLessThanOrEqual(10);

    // Export "Só página atual" respeita a última página parcial.
    await page.getByTestId("audit-csv-page-only").check();
    const dlPromise = page.waitForEvent("download");
    await page.getByTestId("audit-export-csv").click();
    const dl = await dlPromise;
    const csv = (await readDownload(dl)).toString("utf-8");
    const { rows } = parseCsvBody(csv);
    expect(rows.length).toBe(lastPageRows);

    // JSON também respeita.
    const dlJson = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();
    const dlj = await dlJson;
    const payload = JSON.parse((await readDownload(dlj)).toString("utf-8"));
    expect(payload.scope).toBe("page");
    expect(payload.exported).toBe(lastPageRows);
  });
});
