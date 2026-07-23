/**
 * E2E: telemetria dos eventos de export JSON — start, progress, cancel,
 * failure, retry e success. Consulta o buffer em `window.__nertrackerTelemetry`.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";

type TEvent = { event: string; level?: string; context?: Record<string, unknown> };

async function readTelemetry(page: import("@playwright/test").Page): Promise<TEvent[]> {
  return page.evaluate(
    () => ((window as unknown as { __nertrackerTelemetry?: TEvent[] }).__nertrackerTelemetry ?? []) as TEvent[],
  );
}

async function seed(page: import("@playwright/test").Page, n: number, opts?: { forceFail?: boolean }) {
  await page.addInitScript(
    ({ key, n, forceFail }) => {
      const now = Date.now();
      const items = [] as unknown[];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${String(i).padStart(4, "0")}`,
          action: "export_success",
          actorId: null,
          actorEmail: "admin@test.local",
          target: `integ_${i % 3}`,
          targetType: "integration",
          details: `payload-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
      if (forceFail) (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
    },
    { key: KEY, n, forceFail: !!opts?.forceFail },
  );
}

test("telemetria emite start/progress/success no fluxo feliz", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 1500);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-json").click();
  await dlPromise;

  const events = await readTelemetry(page);
  const names = events.map((e) => e.event);
  expect(names).toContain("export_json_start");
  expect(names).toContain("export_json_success");
  expect(names.filter((n) => n === "export_json_progress").length).toBeGreaterThan(0);

  const start = events.find((e) => e.event === "export_json_start");
  expect(start?.context?.scope).toBe("all-filtered");
  expect(typeof start?.context?.correlationId).toBe("string");
});

test("telemetria emite cancel ao interromper o stream", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 4000);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-progress")).toBeVisible({ timeout: 5000 });
  await page.getByTestId("audit-json-stream-cancel").click();
  await expect(page.getByTestId("audit-json-stream-progress")).toBeHidden({ timeout: 5000 });

  const events = await readTelemetry(page);
  const names = events.map((e) => e.event);
  expect(names).toContain("export_json_cancel");
  const cancel = events.find((e) => e.event === "export_json_cancel");
  expect(cancel?.level).toBe("warning");
});

test("telemetria emite failure e retry ao recuperar do erro", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 300, { forceFail: true });
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-error")).toBeVisible({ timeout: 10_000 });

  await page.evaluate(() => {
    delete (window as unknown as { __forceExportFailure?: string }).__forceExportFailure;
  });
  const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-json-stream-retry").click();
  await dlPromise;

  const events = await readTelemetry(page);
  const names = events.map((e) => e.event);
  expect(names).toContain("export_json_failure");
  expect(names).toContain("export_json_retry");
  expect(names).toContain("export_json_success");

  const failure = events.find((e) => e.event === "export_json_failure");
  expect(failure?.level).toBe("error");
  expect(typeof failure?.context?.error).toBe("string");
});
