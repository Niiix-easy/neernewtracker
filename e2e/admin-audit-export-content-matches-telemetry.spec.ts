/**
 * E2E: conteúdo exportado (CSV cabeçalho/linhas e JSON chaves/registros)
 * corresponde ao rowCount de telemetria e ao banner de sucesso.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; context?: Record<string, unknown> };

async function readTelemetry(page: Page): Promise<TEvent[]> {
  return page.evaluate(
    () => ((window as unknown as { __nertrackerTelemetry?: TEvent[] }).__nertrackerTelemetry ?? []) as TEvent[],
  );
}

async function seed(page: Page, n: number) {
  await page.addInitScript(({ key, n }) => {
    const now = Date.now();
    const items = [] as unknown[];
    for (let i = 0; i < n; i++) {
      items.push({
        id: `corr_${i}`,
        action: "export_success",
        actorId: null,
        actorEmail: "admin@test.local",
        target: `integ-${i}`,
        targetType: "integration",
        details: `p-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
  }, { key: KEY, n });
}

test("Conteúdo do export CSV/JSON bate com telemetria/rowCount", async ({ page }) => {
  test.setTimeout(90_000);
  const rows = 25;
  await loginAdminOrMock(page, "");
  await seed(page, rows);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  // CSV
  const dlCsv = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-csv").click();
  const csv = await dlCsv;
  await page.getByTestId("audit-csv-stream-success").waitFor({ timeout: 15_000 });
  const csvText = await readFile(await csv.path(), "utf8");
  const csvLines = csvText.split(/\r?\n/).filter((l) => l.length > 0);
  const csvHeader = csvLines[0];
  expect(csvHeader.split(",").length).toBeGreaterThan(1);
  const csvDataLines = csvLines.length - 1;

  const csvRowsBanner = Number((await page.getByTestId("audit-csv-stream-success-rows").innerText()).match(/rowCount=(\d+)/)![1]);
  expect(csvDataLines).toBe(csvRowsBanner);

  // JSON
  const dlJson = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-json").click();
  const json = await dlJson;
  await page.getByTestId("audit-json-stream-success").waitFor({ timeout: 15_000 });
  const jsonText = await readFile(await json.path(), "utf8");
  // Pode ser stream ndjson ou array; tenta ambos
  let jsonRows: unknown[] = [];
  try {
    const parsed = JSON.parse(jsonText);
    jsonRows = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { rows?: unknown[] }).rows) ? (parsed as { rows: unknown[] }).rows : [];
  } catch {
    jsonRows = jsonText.split(/\n/).filter((l) => l.trim().length > 0).map((l) => JSON.parse(l));
  }
  const jsonRowsBanner = Number((await page.getByTestId("audit-json-stream-success-rows").innerText()).match(/rowCount=(\d+)/)![1]);
  expect(jsonRows.length).toBe(jsonRowsBanner);
  expect(Object.keys(jsonRows[0] as Record<string, unknown>).length).toBeGreaterThan(1);

  // Telemetria success bate com o que foi baixado
  const events = await readTelemetry(page);
  const csvSuccess = [...events].reverse().find((e) => e.event === "export_csv_success");
  const jsonSuccess = [...events].reverse().find((e) => e.event === "export_json_success");
  expect(csvSuccess?.context?.rowCount).toBe(csvDataLines);
  expect(jsonSuccess?.context?.rowCount).toBe(jsonRows.length);
});
