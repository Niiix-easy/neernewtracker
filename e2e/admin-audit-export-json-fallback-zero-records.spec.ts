/**
 * E2E: caminho de fallback JSON→CSV com ZERO registros.
 * Força `globalThis.__auditStreamPayloadLimit = 0` para que o
 * streamJsonExport devolva `status:"fallback"` mesmo com 0 linhas.
 * Valida:
 *  - filename baixado usa .fallback.csv e contém cid-<correlationId>
 *  - banner de sucesso indica "fallback", role=status, aria-live=polite,
 *    aria-atomic=true, aria-describedby correto
 *  - rowCount=0 no banner e na telemetria
 *  - durationMs presente e coerente (>= 0)
 *  - ordem start → fallback com correlationId/scope coerentes
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; context?: Record<string, unknown> };

async function seedEmptyForceFallback(page: Page) {
  await page.addInitScript(({ key }) => {
    window.localStorage.setItem(key, JSON.stringify([]));
    (globalThis as unknown as { __auditStreamPayloadLimit?: number }).__auditStreamPayloadLimit = 0;
  }, { key: KEY });
}

function san(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40);
}

test("Fallback JSON→CSV com zero registros: banner, ARIA e telemetria coerentes", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seedEmptyForceFallback(page);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-json").click();
  const dl = await dlPromise;

  const name = dl.suggestedFilename();
  expect(name.endsWith(".fallback.csv")).toBe(true);

  const banner = page.getByTestId("audit-json-stream-success");
  await expect(banner).toBeVisible({ timeout: 10_000 });
  await expect(banner).toHaveAttribute("role", "status");
  await expect(banner).toHaveAttribute("aria-live", "polite");
  await expect(banner).toHaveAttribute("aria-atomic", "true");
  await expect(banner).toHaveAttribute("aria-describedby", "audit-json-stream-success-desc");
  await expect(banner).toContainText(/fallback/i);

  await expect(page.getByTestId("audit-json-stream-success-rows")).toHaveText(/rowCount=0/);
  const dText = await page.getByTestId("audit-json-stream-success-duration").innerText();
  const m = dText.match(/durationMs=(\d+)/);
  expect(m).not.toBeNull();
  expect(Number(m![1])).toBeGreaterThanOrEqual(0);

  const cidText = await page.getByTestId("audit-json-stream-success-correlation").innerText();
  const bannerCid = cidText.match(/correlationId=([\w:-]+)/)![1];
  expect(name).toContain(`cid-${san(bannerCid)}`);

  const events = (await page.evaluate(
    () => ((window as unknown as { __nertrackerTelemetry?: TEvent[] }).__nertrackerTelemetry ?? []) as TEvent[],
  )) as TEvent[];
  const startIdx = events.findIndex((e) => e.event === "export_json_start" && e.context?.correlationId === bannerCid);
  const fbIdx = events.findIndex((e) => e.event === "export_json_fallback" && e.context?.correlationId === bannerCid);
  expect(startIdx).toBeGreaterThanOrEqual(0);
  expect(fbIdx).toBeGreaterThan(startIdx);
  expect(events[fbIdx].context?.rowCount).toBe(0);
  expect(events[fbIdx].context?.scope).toBe(events[startIdx].context?.scope);
  expect(typeof events[fbIdx].context?.durationMs === "number").toBe(true);
  expect(Number(events[fbIdx].context?.durationMs)).toBeGreaterThanOrEqual(0);

  // Não deve haver failure para o mesmo correlationId
  const failIdx = events.findIndex((e) => e.event === "export_json_failure" && e.context?.correlationId === bannerCid);
  expect(failIdx).toBe(-1);
});
