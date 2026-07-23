/**
 * E2E: telemetria do "Tentar novamente" (JSON) inclui `originalCorrelationId`
 * igual ao correlationId do erro original e mantém o mesmo `scope`, sem
 * recarregar a página (verificado por marker preservado no window).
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
    for (let i = 0; i < 150; i++) {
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
    (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
  }, { key: KEY });
}

test("Retry JSON: evento inclui originalCorrelationId e mesmo scope sem reload", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  // Marker para detectar reload da página.
  await page.evaluate(() => {
    (window as unknown as { __noReloadMarker?: string }).__noReloadMarker = "keep-me";
  });

  // Primeira execução: falha e mostra o banner.
  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-error")).toBeVisible({ timeout: 10_000 });

  const raw = await page.getByTestId("audit-json-stream-error-correlation").innerText();
  const originalId = raw.match(/correlationId=([\w:-]+)/)![1];

  const before = await readTelemetry(page);
  const startEvent = before.find((e) => e.event === "export_json_start");
  expect(startEvent?.context?.correlationId).toBe(originalId);
  const originalScope = String(startEvent?.context?.scope);
  expect(originalScope).toBe("all-filtered");

  // Retry.
  await page.getByTestId("audit-json-stream-retry").click();
  // Aguarda emissão do retry.
  await page.waitForFunction(() => {
    const buf = (window as unknown as { __nertrackerTelemetry?: Array<{ event: string }> }).__nertrackerTelemetry ?? [];
    return buf.some((e) => e.event === "export_json_retry");
  }, undefined, { timeout: 10_000 });

  // Marker preservado (não houve reload).
  const marker = await page.evaluate(
    () => (window as unknown as { __noReloadMarker?: string }).__noReloadMarker,
  );
  expect(marker).toBe("keep-me");

  const events = await readTelemetry(page);
  const retry = events.find((e) => e.event === "export_json_retry");
  expect(retry, "deve emitir export_json_retry").toBeTruthy();
  expect(retry!.context?.originalCorrelationId).toBe(originalId);
  expect(retry!.context?.scope).toBe(originalScope);
  expect(retry!.context?.retry).toBe(true);
  // O correlationId novo deve ser diferente do original.
  expect(retry!.context?.correlationId).not.toBe(originalId);
  expect(String(retry!.context?.correlationId ?? "")).toMatch(/^json-/);
});
