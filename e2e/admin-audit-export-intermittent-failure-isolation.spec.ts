/**
 * E2E: falha intermitente no export. Em cada tentativa, banner+telemetria
 * mantêm correlationId único e sequência start→failure sem misturar dados.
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
        id: `corr_${i}`, action: "export_success", actorId: null,
        actorEmail: "admin@test.local", target: "integ", targetType: "integration",
        details: `p-${i}`, route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
    (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
  }, { key: KEY, n });
}

test("Falha intermitente JSON: cada tentativa tem correlationId único e start→failure isolado", async ({ page }) => {
  test.setTimeout(90_000);
  await loginAdminOrMock(page, "");
  await seed(page, 200);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  const cids: string[] = [];

  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt === 1) {
      await page.getByTestId("audit-export-json").click();
    } else {
      // Retry pelo botão do banner sem recarregar
      await page.getByTestId("audit-json-stream-retry").click();
    }
    const banner = page.getByTestId("audit-json-stream-error");
    await expect(banner).toBeVisible({ timeout: 15_000 });
    const corr = await page.getByTestId("audit-json-stream-error-correlation").innerText();
    const cid = corr.match(/correlationId=([\w:-]+)/)![1];
    cids.push(cid);

    // Cada tentativa tem seu próprio par start→failure ligados por cid
    const events = await readTelemetry(page);
    const start = events.findIndex((e) => e.event === "export_json_start" && e.context?.correlationId === cid);
    const fail = events.findIndex((e) => e.event === "export_json_failure" && e.context?.correlationId === cid);
    expect(start, `start #${attempt}`).toBeGreaterThanOrEqual(0);
    expect(fail, `failure #${attempt}`).toBeGreaterThan(start);

    // Nenhum success/data de outra tentativa entre start e failure desta
    const between = events.slice(start + 1, fail);
    for (const e of between) {
      if (e.context?.correlationId && e.context.correlationId !== cid && String(e.event).startsWith("export_json_")) {
        throw new Error(`Tentativa ${attempt}: evento de outro cid dentro da faixa start→failure: ${e.event}`);
      }
    }
  }

  // Todos os cids distintos
  expect(new Set(cids).size).toBe(cids.length);
});
