/**
 * E2E: telemetria do "Copiar ID" no banner de erro do export JSON.
 * Valida role="status" + aria-live="polite", feedback acessível,
 * consistência do clipboard e emissão de start/success com
 * correlationId + scope.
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

async function seed(page: Page) {
  await page.addInitScript(({ key }) => {
    const now = Date.now();
    const items = [] as unknown[];
    for (let i = 0; i < 220; i++) {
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
    (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
    const store: { text: string } = { text: "" };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (t: string) => { store.text = t; },
        readText: async () => store.text,
      },
    });
    (window as unknown as { __clipboardStore?: typeof store }).__clipboardStore = store;
  }, { key: KEY });
}

test("JSON: Copiar ID emite telemetria e anuncia via aria-live", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-error")).toBeVisible({ timeout: 10_000 });

  const raw = await page.getByTestId("audit-json-stream-error-correlation").innerText();
  const m = raw.match(/correlationId=([\w:-]+)/);
  expect(m).not.toBeNull();
  const id = m![1];

  const status = page.getByTestId("audit-json-stream-copy-status");
  await expect(status).toHaveAttribute("role", "status");
  await expect(status).toHaveAttribute("aria-live", "polite");
  await expect(status).toHaveAttribute("aria-atomic", "true");

  await page.getByTestId("audit-json-stream-error-copy").click();

  await expect(status).toContainText(id, { timeout: 3000 });

  const copied = await page.evaluate(
    () => (window as unknown as { __clipboardStore?: { text: string } }).__clipboardStore?.text ?? "",
  );
  expect(copied).toBe(id);

  const events = await readTelemetry(page);
  const start = events.find((e) => e.event === "export_json_copy_correlation_start");
  const success = events.find((e) => e.event === "export_json_copy_correlation_success");
  expect(start, "deve emitir start").toBeTruthy();
  expect(success, "deve emitir success").toBeTruthy();
  expect(start!.context?.correlationId).toBe(id);
  expect(start!.context?.scope).toBe("error-banner");
  expect(success!.context?.correlationId).toBe(id);
  expect(success!.context?.scope).toBe("error-banner");
});
