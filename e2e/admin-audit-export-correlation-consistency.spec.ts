/**
 * E2E: o correlationId exibido no banner de erro (JSON e CSV) deve ser
 * consistente com o correlationId emitido nos eventos de telemetria
 * (start/failure) do mesmo export.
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

async function seed(page: Page, n: number, kind: "json" | "csv") {
  await page.addInitScript(
    ({ key, n, kind }) => {
      const now = Date.now();
      const items = [] as unknown[];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${i}`,
          action: "export_success",
          actorId: null,
          actorEmail: "admin@test.local",
          target: `integ_${i % 2}`,
          targetType: "integration",
          details: `payload-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
      (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = kind;
    },
    { key: KEY, n, kind },
  );
}

async function extractIdFromBanner(page: Page, testid: string): Promise<string> {
  const raw = await page.getByTestId(testid).innerText();
  const m = raw.match(/correlationId=([\w:-]+)/);
  expect(m, `banner ${testid} deve exibir correlationId=<id>`).not.toBeNull();
  return m![1];
}

test("JSON: correlationId do banner de erro bate com telemetria start/failure", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 300, "json");
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-error")).toBeVisible({ timeout: 10_000 });

  const bannerId = await extractIdFromBanner(page, "audit-json-stream-error-correlation");
  const events = await readTelemetry(page);
  const start = events.find((e) => e.event === "export_json_start");
  const failure = events.find((e) => e.event === "export_json_failure");
  expect(start?.context?.correlationId).toBe(bannerId);
  expect(failure?.context?.correlationId).toBe(bannerId);
});

test("CSV: correlationId do banner de erro bate com telemetria start/failure", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 300, "csv");
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-csv").click();
  await expect(page.getByTestId("audit-csv-stream-error")).toBeVisible({ timeout: 10_000 });

  const bannerId = await extractIdFromBanner(page, "audit-csv-stream-error-correlation");
  const events = await readTelemetry(page);
  const start = events.find((e) => e.event === "export_csv_start");
  const failure = events.find((e) => e.event === "export_csv_failure");
  expect(start?.context?.correlationId).toBe(bannerId);
  expect(failure?.context?.correlationId).toBe(bannerId);
});
