/**
 * E2E: exports CSV e JSON em sequência produzem correlationIds únicos.
 * Valida que cada download tem cid diferente no filename, na telemetria
 * e no banner de sucesso (announce acessível), sem troca de escopo.
 * Também garante ordem start→success para cada formato e durationMs > 0.
 */
import { test, expect, type Page } from "@playwright/test";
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
        target: "integ",
        targetType: "integration",
        details: `p-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
  }, { key: KEY, n });
}

function san(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40);
}

test("Sequência CSV→JSON: cada export tem correlationId único", async ({ page }) => {
  test.setTimeout(90_000);
  await loginAdminOrMock(page, "");
  await seed(page, 400);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  // CSV
  const dl1 = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-csv").click();
  const csvDl = await dl1;
  await page.getByTestId("audit-csv-stream-success").waitFor({ timeout: 10_000 });
  const csvBannerCid = (await page
    .getByTestId("audit-csv-stream-success-correlation")
    .innerText()).match(/correlationId=([\w:-]+)/)![1];

  // JSON
  const dl2 = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-json").click();
  const jsonDl = await dl2;
  await page.getByTestId("audit-json-stream-success").waitFor({ timeout: 10_000 });
  const jsonBannerCid = (await page
    .getByTestId("audit-json-stream-success-correlation")
    .innerText()).match(/correlationId=([\w:-]+)/)![1];

  expect(csvBannerCid).not.toBe(jsonBannerCid);

  // Filenames devem carregar seus próprios cids sanitizados
  expect(csvDl.suggestedFilename()).toContain(`cid-${san(csvBannerCid)}`);
  expect(jsonDl.suggestedFilename()).toContain(`cid-${san(jsonBannerCid)}`);

  // Scope permanece igual (não muda entre exports)
  const scopeMatch = (n: string) => n.match(/_scope-(page|all)_/)![1];
  expect(scopeMatch(csvDl.suggestedFilename())).toBe(scopeMatch(jsonDl.suggestedFilename()));

  // Telemetria: start antes de success em cada formato, cids únicos e coerentes com banners
  const events = await readTelemetry(page);
  const csvStart = events.findIndex((e) => e.event === "export_csv_start" && e.context?.correlationId === csvBannerCid);
  const csvSuccess = events.findIndex((e) => e.event === "export_csv_success" && e.context?.correlationId === csvBannerCid);
  const jsonStart = events.findIndex((e) => e.event === "export_json_start" && e.context?.correlationId === jsonBannerCid);
  const jsonSuccess = events.findIndex((e) => e.event === "export_json_success" && e.context?.correlationId === jsonBannerCid);
  expect(csvStart).toBeGreaterThanOrEqual(0);
  expect(csvSuccess).toBeGreaterThan(csvStart);
  expect(jsonStart).toBeGreaterThanOrEqual(0);
  expect(jsonSuccess).toBeGreaterThan(jsonStart);

  for (const [start, success] of [[csvStart, csvSuccess], [jsonStart, jsonSuccess]] as const) {
    const s = events[start];
    const ok = events[success];
    expect(ok.context?.scope).toBe(s.context?.scope);
    expect(Number(ok.context?.durationMs)).toBeGreaterThan(0);
    expect(typeof ok.context?.rowCount === "number").toBe(true);
  }
});
