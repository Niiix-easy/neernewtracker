/**
 * E2E: export com zero registros (sem resultados).
 * Valida rowCount=0, banner de sucesso acessível (role=status, aria-live,
 * aria-atomic, aria-describedby), durationMs coerente e correlationId
 * consistente entre banner e telemetria (start antes de success).
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; context?: Record<string, unknown> };

async function seedEmpty(page: Page) {
  await page.addInitScript(({ key }) => {
    window.localStorage.setItem(key, JSON.stringify([]));
  }, { key: KEY });
}

for (const kind of ["csv", "json"] as const) {
  test(`Export ${kind.toUpperCase()} com zero registros: rowCount=0 e a11y OK`, async ({ page }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await seedEmpty(page);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByTestId(`audit-export-${kind}`).click();
    await dlPromise;

    const banner = page.getByTestId(`audit-${kind}-stream-success`);
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toHaveAttribute("role", "status");
    await expect(banner).toHaveAttribute("aria-live", "polite");
    await expect(banner).toHaveAttribute("aria-atomic", "true");
    await expect(banner).toHaveAttribute("aria-describedby", `audit-${kind}-stream-success-desc`);

    await expect(page.getByTestId(`audit-${kind}-stream-success-rows`)).toHaveText(/rowCount=0/);
    const dText = await page.getByTestId(`audit-${kind}-stream-success-duration`).innerText();
    const m = dText.match(/durationMs=(\d+)/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(0);

    const cidText = await page.getByTestId(`audit-${kind}-stream-success-correlation`).innerText();
    const bannerCid = cidText.match(/correlationId=([\w:-]+)/)![1];

    const events = (await page.evaluate(
      () => ((window as unknown as { __nertrackerTelemetry?: TEvent[] }).__nertrackerTelemetry ?? []) as TEvent[],
    )) as TEvent[];
    const startIdx = events.findIndex((e) => e.event === `export_${kind}_start` && e.context?.correlationId === bannerCid);
    const okIdx = events.findIndex((e) => e.event === `export_${kind}_success` && e.context?.correlationId === bannerCid);
    expect(startIdx).toBeGreaterThanOrEqual(0);
    expect(okIdx).toBeGreaterThan(startIdx);
    expect(events[okIdx].context?.rowCount).toBe(0);
    expect(events[okIdx].context?.scope).toBe(events[startIdx].context?.scope);
    expect(typeof events[okIdx].context?.durationMs === "number").toBe(true);
  });
}
