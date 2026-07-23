/**
 * E2E: conjunto GRANDE forçando export chunked (JSON streaming + CSV chunked).
 * Popula ~5000 linhas para exercer o pipeline com múltiplos chunks.
 * Valida:
 *  - filename inclui `cid-<correlationId>` para CSV e JSON
 *  - durationMs > 0 nos banners de sucesso e na telemetria
 *  - eventos `export_*_progress` são emitidos (chunking ativo)
 *  - ordem start → progress → success com correlationId/scope coerentes
 *  - rowCount consistente entre banner, telemetria e conjunto seedado
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
const N = 5_000;
type TEvent = { event: string; context?: Record<string, unknown> };

async function seedLarge(page: Page) {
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
        details: `evento-${i}-${Math.random().toString(36).slice(2, 10)}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
  }, { key: KEY, n: N });
}

function san(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40);
}

for (const kind of ["csv", "json"] as const) {
  test(`Conjunto grande (~${N}): ${kind.toUpperCase()} chunked mantém cid, durationMs e telemetria`, async ({ page }) => {
    test.setTimeout(120_000);
    await loginAdminOrMock(page, "");
    await seedLarge(page);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    const dlPromise = page.waitForEvent("download", { timeout: 90_000 });
    await page.getByTestId(`audit-export-${kind}`).click();
    const dl = await dlPromise;

    const banner = page.getByTestId(`audit-${kind}-stream-success`);
    await expect(banner).toBeVisible({ timeout: 30_000 });

    const cidText = await page.getByTestId(`audit-${kind}-stream-success-correlation`).innerText();
    const bannerCid = cidText.match(/correlationId=([\w:-]+)/)![1];
    expect(dl.suggestedFilename()).toContain(`cid-${san(bannerCid)}`);

    const dText = await page.getByTestId(`audit-${kind}-stream-success-duration`).innerText();
    const durMs = Number(dText.match(/durationMs=(\d+)/)![1]);
    expect(durMs).toBeGreaterThan(0);

    const rowsText = await page.getByTestId(`audit-${kind}-stream-success-rows`).innerText();
    const bannerRows = Number(rowsText.match(/rowCount=(\d+)/)![1]);
    expect(bannerRows).toBe(N);

    const events = (await page.evaluate(
      () => ((window as unknown as { __nertrackerTelemetry?: TEvent[] }).__nertrackerTelemetry ?? []) as TEvent[],
    )) as TEvent[];
    const startIdx = events.findIndex((e) => e.event === `export_${kind}_start` && e.context?.correlationId === bannerCid);
    const okIdx = events.findIndex((e) => e.event === `export_${kind}_success` && e.context?.correlationId === bannerCid);
    expect(startIdx).toBeGreaterThanOrEqual(0);
    expect(okIdx).toBeGreaterThan(startIdx);

    const progresses = events.filter(
      (e) => e.event === `export_${kind}_progress` && e.context?.correlationId === bannerCid,
    );
    expect(progresses.length, "chunking deve emitir progress").toBeGreaterThan(0);
    // Cada progress ocorre entre start e success
    for (const p of progresses) {
      const pIdx = events.indexOf(p);
      expect(pIdx).toBeGreaterThan(startIdx);
      expect(pIdx).toBeLessThan(okIdx);
    }

    expect(events[okIdx].context?.scope).toBe(events[startIdx].context?.scope);
    expect(events[okIdx].context?.rowCount).toBe(N);
    expect(Number(events[okIdx].context?.durationMs)).toBeGreaterThan(0);
  });
}
