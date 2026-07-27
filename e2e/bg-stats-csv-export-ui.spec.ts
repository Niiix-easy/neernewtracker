/**
 * E2E: exporta o CSV do resumo por período pela UI do painel de exportações,
 * aguarda o progresso finalizar e valida o conteúdo do arquivo baixado
 * (colunas periodo_id/selecionado e totais por status).
 */
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const JOBS_KEY = "neertracker.bg-export.jobs.v1";
const AUDIT_KEY = "neertracker.bg-export.csv-audit.v1";
const ROUTE = "/dev/bg-exports";

/** 3 concluídos, 2 falhados, 1 cancelado — todos dentro de 24h. */
function seedJobs() {
  const now = Date.now();
  const mk = (id: string, status: string, error?: string) => ({
    id,
    createdAt: now - 60_000,
    runAt: now - 60_000,
    filename: `${id}.csv`,
    format: "csv",
    header: ["A"],
    keys: ["a"],
    rows: [{ a: 1 }],
    total: 1,
    status,
    attempts: 1,
    maxAttempts: 5,
    ...(error ? { error } : {}),
  });
  return [
    mk("d1", "done"), mk("d2", "done"), mk("d3", "done"),
    mk("e1", "error", "boom"), mk("e2", "error", "boom"),
    mk("c1", "canceled"),
  ];
}

async function openPanel(page: Page) {
  await page.goto(ROUTE, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await page.evaluate(
    ([key, jobs]) => {
      localStorage.setItem(key as string, jobs as string);
      localStorage.removeItem("neertracker.bg-export.csv-audit.v1");
    },
    [JOBS_KEY, JSON.stringify(seedJobs())],
  );
  await page.goto(ROUTE);
  const panel = page.getByTestId("bg-exports-panel");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  return panel;
}

test.describe("Export CSV do resumo pela UI", () => {
  test("progresso finaliza e o arquivo contém periodo_id/selecionado e totais por status", async ({ page }) => {
    await openPanel(page);

    // Período "Tudo" para incluir todos os jobs semeados.
    await page.getByTestId("bg-exports-stats-period-all").click();
    await page.getByTestId("bg-exports-stats-csv-ids").check();

    const downloadPromise = page.waitForEvent("download", { timeout: 20_000 });
    await page.getByTestId("bg-exports-stats-csv").click();

    // Estado final: painel "arquivo pronto" com contagem de jobs.
    const summary = page.getByTestId("bg-exports-stats-csv-summary");
    await expect(summary).toBeVisible({ timeout: 20_000 });
    await expect(summary).toContainText("Arquivo pronto");
    await expect(summary).toContainText("6 job(s) processados");
    await expect(summary).toContainText("6 job_id(s)");
    // Métricas de execução (tempo total e tamanho do arquivo) no resumo final.
    await expect(page.getByTestId("bg-exports-stats-csv-size")).toContainText(/\d+(\.\d+)?\s(B|KB|MB)/);
    await expect(page.getByTestId("bg-exports-stats-csv-duration")).toContainText(/\d+(\.\d+)?\s(ms|s)/);
    await expect(page.getByTestId("bg-exports-stats-csv-progress")).toHaveCount(0);
    await expect(page.getByTestId("bg-exports-stats-csv-error")).toHaveCount(0);

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^bg-exports-resumo-all-.*\.csv$/);
    const csv = readFileSync(await download.path(), "utf8");

    // Cabeçalho do resumo.
    const header = csv.replace(/^\ufeff/, "").split("\n")[0].split(",");
    for (const col of ["periodo", "periodo_id", "selecionado", "escopo", "total", "concluidos", "falhados", "cancelados"]) {
      expect(header).toContain(col);
    }

    // Uma linha por período, com o período selecionado marcado uma única vez.
    const lines = csv.replace(/^\ufeff/, "").split("\n");
    const rows = lines.slice(1, 5).map((l) => {
      const cells = l.split(",");
      return Object.fromEntries(header.map((h, i) => [h, cells[i]]));
    });
    expect(rows.map((r) => r.periodo_id)).toEqual(["1d", "7d", "30d", "all"]);
    expect(rows.filter((r) => r.selecionado === "sim")).toHaveLength(1);
    expect(rows.find((r) => r.periodo_id === "all")?.selecionado).toBe("sim");

    // Totais por status corretos em todos os períodos (jobs criados há 1 minuto).
    for (const r of rows) {
      expect(r.total).toBe("6");
      expect(r.concluidos).toBe("3");
      expect(r.falhados).toBe("2");
      expect(r.cancelados).toBe("1");
    }

    // Seção opcional de auditoria com os job_ids.
    expect(csv).toContain("# job_ids (6)");
    expect(csv).toContain("periodo=all");
    for (const id of ["d1", "d2", "d3", "e1", "e2", "c1"]) expect(csv).toContain(id);

    // Trilha de auditoria local registrada com filtros e contagens.
    const audit = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "[]"), AUDIT_KEY);
    expect(audit.length).toBeGreaterThan(0);
    expect(audit[0]).toMatchObject({
      periodoId: "all",
      statusFiltro: "all",
      jobs: 6,
      jobIds: 6,
      incluiJobIds: true,
      status: "success",
    });
    expect(typeof audit[0].durationMs).toBe("number");
    expect(audit[0].bytes).toBeGreaterThan(0);
    expect(String(audit[0].correlationId)).toMatch(/^exp_/);
  });

  test("filtro de status reduz os job_ids exportados", async ({ page }) => {
    await openPanel(page);
    await page.getByTestId("bg-exports-stats-period-all").click();
    await page.getByTestId("bg-exports-stat-error").click();
    await page.getByTestId("bg-exports-stats-csv-ids").check();

    const downloadPromise = page.waitForEvent("download", { timeout: 20_000 });
    await page.getByTestId("bg-exports-stats-csv").click();
    await expect(page.getByTestId("bg-exports-stats-csv-summary")).toBeVisible({ timeout: 20_000 });

    const csv = readFileSync(await (await downloadPromise).path(), "utf8");
    expect(csv).toContain("# job_ids (2)");
    expect(csv).toContain("status=error");
    expect(csv).toContain("e1");
    expect(csv).not.toContain("d1");
  });
});

test.describe("Cancelamento do export CSV", () => {
  /** Volume alto para que a geração em streaming dure o suficiente para o clique. */
  function seedManyJobs(n: number) {
    const now = Date.now();
    return Array.from({ length: n }, (_, i) => ({
      id: `b${i}`,
      createdAt: now - 60_000,
      runAt: now - 60_000,
      filename: `b${i}.csv`,
      format: "csv",
      header: ["A"],
      keys: ["a"],
      rows: [],
      total: 1,
      status: i % 5 === 0 ? "error" : "done",
      attempts: 1,
      maxAttempts: 5,
    }));
  }

  test("botão cancelar interrompe o export e a UI finaliza em estado cancelado", async ({ page }) => {
    await page.goto("/dev/bg-exports?csvDelay=40", { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle");
    await page.evaluate(
      ([key, jobs]) => {
        localStorage.setItem(key as string, jobs as string);
        localStorage.removeItem("neertracker.bg-export.csv-audit.v1");
      },
      ["neertracker.bg-export.jobs.v1", JSON.stringify(seedManyJobs(2000))],
    );
    await page.goto("/dev/bg-exports?csvDelay=40");
    await expect(page.getByTestId("bg-exports-panel")).toBeVisible({ timeout: 15_000 });

    await page.getByTestId("bg-exports-stats-period-all").click();
    await page.getByTestId("bg-exports-stats-csv-ids").check();
    await page.getByTestId("bg-exports-stats-csv").click();
    await page.getByTestId("bg-exports-stats-csv-cancel").click({ timeout: 10_000 });

    const canceled = page.getByTestId("bg-exports-stats-csv-canceled");
    await expect(canceled).toBeVisible({ timeout: 20_000 });
    await expect(canceled).toContainText("Exportação cancelada");
    await expect(canceled).toContainText("nenhum arquivo foi gerado");
    await expect(page.getByTestId("bg-exports-stats-csv-progress")).toHaveCount(0);
    await expect(page.getByTestId("bg-exports-stats-csv-summary")).toHaveCount(0);

    const audit = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "[]"), AUDIT_KEY);
    expect(audit[0]).toMatchObject({ status: "canceled" });
    expect(typeof audit[0].durationMs).toBe("number");
  });
});
