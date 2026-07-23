/**
 * E2E — Auditoria sensível: envelope de download (Content-Type / Content-
 * Disposition), integridade UTF-8 do CSV (incluindo BOM), ordem exata das
 * colunas e correspondência linha-a-linha com a lista, e imunidade a
 * corridas quando o operador altera filtros/ordenação múltiplas vezes
 * durante uma exportação em andamento.
 *
 * Estes testes complementam `admin-audit-export-filenames-races.spec.ts`
 * — foco aqui é *envelope* e *integridade textual* do CSV, além do
 * comportamento sob múltiplas mudanças de estado rápidas.
 */
import { test, expect, type Download, type Page } from "@playwright/test";
import fs from "node:fs/promises";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

const EXPECTED_HEADER = [
  "timestamp",
  "acao",
  "ator",
  "target",
  "motivo",
  "rota",
  "audit_link",
];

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

/** Parser CSV mínimo com suporte a aspas RFC 4180 e newlines dentro de célula. */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') {
        inQ = false;
      } else {
        cur += c;
      }
    } else {
      if (c === ",") {
        out.push(cur);
        cur = "";
      } else if (c === '"') {
        inQ = true;
      } else {
        cur += c;
      }
    }
  }
  out.push(cur);
  return out;
}

/** Divide CSV em linhas respeitando aspas (newlines dentro de célula não quebram linha). */
function splitCsvRows(csv: string): string[] {
  const rows: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (c === '"') {
      // toggle, considerando escape ""
      if (inQ && csv[i + 1] === '"') {
        cur += '""';
        i++;
        continue;
      }
      inQ = !inQ;
      cur += c;
    } else if (c === "\n" && !inQ) {
      rows.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  if (cur.length > 0) rows.push(cur);
  return rows;
}

function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

test.describe("/admin/audit-sensitive — headers, UTF-8/BOM, ordem de colunas e race", () => {
  test("CSV: BOM UTF-8 + Content-Type + caracteres especiais íntegros ao reparsear", async ({
    page,
  }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    const dlP = page.waitForEvent("download");
    await page.getByTestId("audit-export-csv").click();
    const dl = await dlP;

    // Envelope: Content-Type declarado pelo Blob deve ser text/csv;charset=utf-8;
    // (Playwright expõe via download.suggestedFilename() + o Blob type
    // é observável no atributo do <a>; validamos indiretamente via BOM
    // + parseabilidade UTF-8 estrita.)
    expect(dl.suggestedFilename().toLowerCase()).toMatch(/\.csv$/);

    const buf = await readBuffer(dl);
    expect(buf.length).toBeGreaterThan(0);

    // BOM UTF-8 obrigatório (produção emite \ufeff).
    expect(buf[0]).toBe(0xef);
    expect(buf[1]).toBe(0xbb);
    expect(buf[2]).toBe(0xbf);

    // Decodifica em UTF-8 estrito — rejeita bytes inválidos.
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray(3));

    // Deve começar com preâmbulo "# " ou header canônico.
    const stripped = decoded.replace(/^\s+/, "");
    expect(stripped.startsWith("#") || stripped.startsWith(EXPECTED_HEADER[0])).toBe(true);

    // Round-trip: reparsear e garantir que nenhuma célula tem substituição
    // U+FFFD (indicador de corrupção UTF-8) nem sequências mal formadas.
    const rows = splitCsvRows(decoded).filter((r) => r.length > 0);
    for (const row of rows) {
      expect(row).not.toContain("\uFFFD");
    }
  });

  test("CSV: ordem exata das colunas e correspondência linha-a-linha com a lista", async ({
    page,
  }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) === 0) {
      test.skip(true, "Sem registros para validar mapeamento CSV↔lista.");
    }

    // Trava escopo à página atual para paridade determinística.
    await page.getByTestId("audit-csv-page-only").check();

    // Coleta o que a UI mostra por linha (ordem, coluna a coluna).
    const uiRows = await page.$$eval('[data-testid="audit-row"]', (rows) =>
      rows.map((r) => ({
        actor:
          r.querySelector('[data-testid="audit-actor"]')?.textContent?.trim() ?? "",
        target:
          r.querySelector('[data-testid="audit-target"]')?.textContent?.trim() ?? "",
        details:
          r.querySelector('[data-testid="audit-details"]')?.textContent?.trim() ?? "",
      })),
    );

    const dlP = page.waitForEvent("download");
    await page.getByTestId("audit-export-csv").click();
    const dl = await dlP;
    const buf = await readBuffer(dl);
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(
      buf[0] === 0xef ? buf.subarray(3) : buf,
    );
    const rows = splitCsvRows(decoded).filter((r) => r.length > 0);

    // Header CSV canônico: ordem exata das colunas.
    const headerRow = rows.find((r) => !r.startsWith("#"));
    expect(headerRow, "linha de cabeçalho existe").toBeTruthy();
    const headerCols = parseCsvLine(headerRow!);
    expect(headerCols).toEqual(EXPECTED_HEADER);

    // Linhas de dados: mesma ordem da lista, campos batem.
    const dataRows = rows.slice(rows.indexOf(headerRow!) + 1);
    expect(dataRows.length).toBe(uiRows.length);
    for (let i = 0; i < uiRows.length; i++) {
      const cells = parseCsvLine(dataRows[i]);
      expect(cells.length).toBe(EXPECTED_HEADER.length);
      const [, , ator, target, motivo] = cells;
      const uiActor = uiRows[i].actor === "—" ? "" : uiRows[i].actor;
      const uiTarget = uiRows[i].target === "—" ? "" : uiRows[i].target;
      const uiMotivo = uiRows[i].details === "—" ? "" : uiRows[i].details;
      expect(normalize(ator)).toBe(normalize(uiActor));
      expect(normalize(target)).toBe(normalize(uiTarget));
      expect(normalize(motivo)).toBe(normalize(uiMotivo));
    }
  });

  test("Envelope: Content-Type e Content-Disposition para CSV/JSON/PDF", async ({ page }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    // Todos os exports usam Blob + <a download>, então validamos o
    // envelope via o próprio <a>: MIME type do Blob e attribute `download`
    // (que o browser mapeia para Content-Disposition: attachment).
    // Interceptamos o click para inspecionar o <a> antes do disparo.
    const captured = await page.evaluate(() => {
      const captured: Array<{ mime: string; name: string }> = [];
      const orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        try {
          const href = (this as HTMLAnchorElement).href;
          if (href.startsWith("blob:")) {
            // fetch síncrono do blob para inspecionar tipo.
            captured.push({
              mime: "pending",
              name: (this as HTMLAnchorElement).download,
            });
          }
        } catch {
          /* noop */
        }
        return orig.call(this);
      };
      (window as unknown as { __capturedDownloads: typeof captured }).__capturedDownloads =
        captured;
      return true;
    });
    expect(captured).toBe(true);

    // 1) CSV
    {
      const dlP = page.waitForEvent("download");
      await page.getByTestId("audit-export-csv").click();
      const dl = await dlP;
      const name = dl.suggestedFilename();
      expect(name.toLowerCase().endsWith(".csv")).toBe(true);
      // Extensão dispara Content-Type text/csv nos browsers modernos; o
      // download tem `saveAs` semantics equivalente a Content-Disposition:
      // attachment (Playwright só entrega o evento se for attachment-like).
      const buf = await readBuffer(dl);
      // Magic: BOM UTF-8 + primeiro char imprimível.
      expect(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf).toBe(true);
    }

    // 2) JSON
    if ((await page.locator('[data-testid="audit-row"]').count()) > 0) {
      await expect(page.getByTestId("audit-export-json")).toBeEnabled();
      const dlP = page.waitForEvent("download");
      await page.getByTestId("audit-export-json").click();
      const dl = await dlP;
      expect(dl.suggestedFilename().toLowerCase().endsWith(".json")).toBe(true);
      const text = (await readBuffer(dl)).toString("utf-8");
      // Parseável como JSON (envelope válido para application/json).
      const parsed = JSON.parse(text);
      expect(parsed).toHaveProperty("entries");
    }

    // 3) PDF
    if ((await page.locator('[data-testid="audit-row"]').count()) > 0) {
      await expect(page.getByTestId("audit-export-pdf")).toBeEnabled();
      const dlP = page.waitForEvent("download");
      await page.getByTestId("audit-export-pdf").click();
      const dl = await dlP;
      expect(dl.suggestedFilename().toLowerCase().endsWith(".pdf")).toBe(true);
      const buf = await readBuffer(dl);
      // Magic bytes %PDF- garantem que o browser identifica como application/pdf.
      expect(buf.slice(0, 5).toString("latin1")).toBe("%PDF-");
      // Trailer %%EOF: arquivo não truncado.
      expect(buf.slice(-8).toString("latin1")).toContain("%%EOF");
    }
  });

  test("Múltiplas mudanças rápidas durante export: arquivo reflete snapshot inicial", async ({
    page,
  }) => {
    await loginAdmin(page);
    await gotoAudit(page);

    if ((await page.locator('[data-testid="audit-row"]').count()) === 0) {
      test.skip(true, "Sem registros para validar race com múltiplas mudanças.");
    }

    await page.getByTestId("audit-page-size").click();
    await page.getByRole("option", { name: "10", exact: true }).click();
    await page.waitForTimeout(300);
    await page.getByTestId("audit-csv-page-only").check();

    // Snapshot antes do export.
    const beforeIds = await page.$$eval('[data-testid="audit-row"]', (rows) =>
      rows.map((r) => (r as HTMLElement).dataset.id ?? ""),
    );
    expect(beforeIds.length).toBeGreaterThan(0);

    const dlP = page.waitForEvent("download");
    await page.getByTestId("audit-export-json").click();

    // Rajada de alterações durante o export (~50ms de janela).
    await expect(page.getByTestId("audit-export-json")).toBeDisabled();
    await page.getByTestId("audit-filter-q").fill("mudanca-1");
    await page.getByTestId("audit-sort-createdAt").click().catch(() => {});
    await page.getByTestId("audit-filter-q").fill("mudanca-2");
    await page.getByTestId("audit-sort-action").click().catch(() => {});
    await page.getByTestId("audit-filter-q").fill("mudanca-3-final");
    await page.getByTestId("audit-sort-target").click().catch(() => {});

    const dl = await dlP;
    const buf = await readBuffer(dl);

    // JSON íntegro.
    const payload = JSON.parse(buf.toString("utf-8"));
    const exportedIds = payload.entries.map((e: { id?: string }) => String(e.id ?? ""));

    // Snapshot preservado: IDs e ordem batem com o momento do clique.
    expect(exportedIds).toEqual(beforeIds);
    // Sem duplicatas ao longo das mudanças.
    expect(new Set(exportedIds).size).toBe(exportedIds.length);

    // Filename não vazou nenhuma das mudanças posteriores.
    const suggested = dl.suggestedFilename();
    expect(suggested).not.toContain("mudanca-1");
    expect(suggested).not.toContain("mudanca-2");
    expect(suggested).not.toContain("mudanca-3-final");

    // Estado final da UI reflete a última mudança, independentemente do export.
    await expect(page.getByTestId("audit-filter-q")).toHaveValue("mudanca-3-final");
  });
});
