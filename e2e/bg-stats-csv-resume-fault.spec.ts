/**
 * E2E: força uma falha temporária ao listar job_ids no meio do export e
 * valida que a retomada continua do último chunk salvo, produzindo um CSV
 * completo e íntegro.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const JOBS_KEY = "neertracker.bg-export.jobs.v1";
const AUDIT_KEY = "neertracker.bg-export.csv-audit.v1";
const PARTIAL_KEY = "neertracker.bg-export.csv-partial.v1";
const ROUTE = "/dev/bg-exports?csvDelay=5";

function seedJobs(n: number) {
  const now = Date.now();
  return Array.from({ length: n }, (_, i) => ({
    id: `j${i}`,
    createdAt: now - 60_000,
    runAt: now - 60_000,
    filename: `j${i}.csv`,
    format: "csv",
    header: ["A"],
    keys: ["a"],
    rows: [],
    total: 1,
    status: i % 4 === 0 ? "error" : "done",
    attempts: 1,
    maxAttempts: 5,
  }));
}

test("falha temporária em job_ids gera checkpoint e a retomada conclui o arquivo", async ({ page }) => {
  await page.goto(ROUTE, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await page.evaluate(
    ([key, jobs]) => {
      localStorage.setItem(key as string, jobs as string);
      localStorage.removeItem("neertracker.bg-export.csv-audit.v1");
      localStorage.removeItem("neertracker.bg-export.csv-partial.v1");
    },
    [JOBS_KEY, JSON.stringify(seedJobs(600))],
  );
  await page.goto(ROUTE);
  await expect(page.getByTestId("bg-exports-panel")).toBeVisible({ timeout: 15_000 });

  // Injeta a falha na etapa de listagem de job_ids.
  await page.evaluate(() => {
    (window as unknown as { __bgCsvFailStage?: string }).__bgCsvFailStage = "job_ids";
  });

  await page.getByTestId("bg-exports-stats-period-all").click();
  await page.getByTestId("bg-exports-stats-csv-ids").check();
  await page.getByTestId("bg-exports-stats-csv").click();

  // Estado final de erro, com causa raiz e opção de retomar.
  const errorBox = page.getByTestId("bg-exports-stats-csv-error");
  await expect(errorBox).toBeVisible({ timeout: 40_000 });
  await expect(errorBox).toContainText("falha temporária injetada");

  // Checkpoint salvo com pelo menos um chunk materializado.
  const partial = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), PARTIAL_KEY);
  expect(partial).toBeTruthy();
  expect(partial.chunkIndex).toBeGreaterThan(0);
  expect(partial.reason).toBe("falha");

  // Falha era temporária: remove a injeção e retoma do último chunk.
  await page.evaluate(() => {
    delete (window as unknown as { __bgCsvFailStage?: string }).__bgCsvFailStage;
  });

  const downloadPromise = page.waitForEvent("download", { timeout: 40_000 });
  await page.getByTestId("bg-exports-stats-csv-error-resume").click();

  const summary = page.getByTestId("bg-exports-stats-csv-summary");
  await expect(summary).toBeVisible({ timeout: 60_000 });
  await expect(summary).toContainText("retomado de checkpoint");
  await expect(page.getByTestId("bg-exports-stats-csv-verify")).toHaveAttribute("data-verify", "ok");

  // Arquivo completo: cabeçalho do resumo + seção de job_ids com todos os ids.
  const csv = readFileSync(await (await downloadPromise).path(), "utf8");
  const header = csv.replace(/^\ufeff/, "").split("\n")[0].split(",");
  expect(header).toContain("periodo_id");
  expect(header).toContain("selecionado");
  expect(csv).toContain("# job_ids (600)");
  expect(csv).toContain("j0");
  expect(csv).toContain("j599");

  // Checkpoint limpo após a conclusão.
  const after = await page.evaluate((k) => localStorage.getItem(k), PARTIAL_KEY);
  expect(after).toBeNull();

  // Auditoria local: falha seguida de sucesso retomado.
  const audit = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "[]"), AUDIT_KEY);
  expect(audit[0]).toMatchObject({ status: "success", resumed: true, verificacao: "ok" });
  expect(audit[1]).toMatchObject({ status: "error" });
});
