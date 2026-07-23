/**
 * E2E: falha no export CSV e JSON exibe durationMs no banner de erro,
 * mantém aria-live/aria-describedby consistentes e emite telemetria com
 * correlationId, scope, rowCount e durationMs coerentes entre start e failure.
 * Também valida que start ocorre antes de failure e durationMs > 0.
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

async function seed(page: Page, kind: "csv" | "json", n: number) {
  await page.addInitScript(({ key, k, n }) => {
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
    (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = k;
  }, { key: KEY, k: kind, n });
}

for (const kind of ["csv", "json"] as const) {
  test(`Falha ${kind.toUpperCase()}: banner com durationMs e telemetria coerente`, async ({ page }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await seed(page, kind, kind === "csv" ? 500 : 300);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    await page.getByTestId(`audit-export-${kind}`).click();

    const banner = page.getByTestId(`audit-${kind}-stream-error`);
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(banner).toHaveAttribute("role", "alert");
    await expect(banner).toHaveAttribute("aria-live", "assertive");
    await expect(banner).toHaveAttribute("aria-atomic", "true");
    await expect(banner).toHaveAttribute("aria-describedby", `audit-${kind}-stream-error-desc`);
    await expect(page.locator(`#audit-${kind}-stream-error-desc`)).toBeVisible();

    const durLoc = page.getByTestId(`audit-${kind}-stream-error-duration`);
    await expect(durLoc).toBeVisible();
    const dText = await durLoc.innerText();
    const m = dText.match(/durationMs=(\d+)/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThan(0);

    const corrText = await page.getByTestId(`audit-${kind}-stream-error-correlation`).innerText();
    const cidMatch = corrText.match(/correlationId=([\w:-]+)/);
    expect(cidMatch).not.toBeNull();
    const bannerCid = cidMatch![1];

    const events = await readTelemetry(page);
    const startIdx = events.findIndex((e) => e.event === `export_${kind}_start` && e.context?.correlationId === bannerCid);
    const failIdx = events.findIndex((e) => e.event === `export_${kind}_failure` && e.context?.correlationId === bannerCid);
    expect(startIdx, "start emitido").toBeGreaterThanOrEqual(0);
    expect(failIdx, "failure emitido").toBeGreaterThan(startIdx);

    const start = events[startIdx];
    const failure = events[failIdx];
    expect(start.context?.scope).toBeTruthy();
    expect(failure.context?.scope).toBe(start.context?.scope);
    expect(typeof start.context?.rowCount === "number").toBe(true);
    expect(typeof failure.context?.rowCount === "number").toBe(true);
    expect(typeof failure.context?.durationMs === "number").toBe(true);
    expect(Number(failure.context?.durationMs)).toBeGreaterThan(0);
  });
}
