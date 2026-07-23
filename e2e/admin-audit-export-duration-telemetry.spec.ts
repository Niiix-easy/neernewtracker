/**
 * E2E: eventos terminais (success/failure/cancel/fallback) dos exports
 * JSON e CSV devem incluir `durationMs` (ms entre start→terminal).
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; level?: string; context?: Record<string, unknown> };

async function readTelemetry(page: Page): Promise<TEvent[]> {
  return page.evaluate(
    () => ((window as unknown as { __nertrackerTelemetry?: TEvent[] }).__nertrackerTelemetry ?? []) as TEvent[],
  );
}

async function seed(page: Page, n: number, forceFail?: "json" | "csv") {
  await page.addInitScript(({ key, n, forceFail }) => {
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
        details: `d-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
    if (forceFail) (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = forceFail;
  }, { key: KEY, n, forceFail });
}

test("JSON success emite durationMs (ms > 0)", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 800);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  const dl = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-json").click();
  await dl;

  const events = await readTelemetry(page);
  const start = events.find((e) => e.event === "export_json_start");
  const success = events.find((e) => e.event === "export_json_success");
  expect(start).toBeTruthy();
  expect(success).toBeTruthy();
  expect(typeof success!.context?.durationMs).toBe("number");
  expect(success!.context?.durationMs as number).toBeGreaterThan(0);
  expect(success!.context?.correlationId).toBe(start!.context?.correlationId);
});

test("JSON failure emite durationMs (ms > 0)", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 200, "json");
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-error")).toBeVisible({ timeout: 10_000 });

  const events = await readTelemetry(page);
  const failure = events.find((e) => e.event === "export_json_failure");
  expect(failure).toBeTruthy();
  expect(typeof failure!.context?.durationMs).toBe("number");
  expect(failure!.context?.durationMs as number).toBeGreaterThanOrEqual(0);
});

test("CSV success (todos filtrados, streaming) emite durationMs", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 800);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  const dl = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-csv").click();
  await dl;

  const events = await readTelemetry(page);
  const start = events.find((e) => e.event === "export_csv_start");
  const success = events.find((e) => e.event === "export_csv_success");
  expect(start).toBeTruthy();
  expect(success).toBeTruthy();
  expect(typeof success!.context?.durationMs).toBe("number");
  expect(success!.context?.durationMs as number).toBeGreaterThan(0);
  expect(success!.context?.correlationId).toBe(start!.context?.correlationId);
});

test("CSV failure emite durationMs", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 400, "csv");
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-csv").click();
  await expect(page.getByTestId("audit-csv-stream-error")).toBeVisible({ timeout: 10_000 });

  const events = await readTelemetry(page);
  const failure = events.find((e) => e.event === "export_csv_failure");
  expect(failure).toBeTruthy();
  expect(typeof failure!.context?.durationMs).toBe("number");
  expect(failure!.context?.durationMs as number).toBeGreaterThanOrEqual(0);
});
