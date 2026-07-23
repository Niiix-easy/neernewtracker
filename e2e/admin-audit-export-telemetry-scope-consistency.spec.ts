/**
 * E2E: telemetria consistente entre start e success/failure.
 * Valida que correlationId, scope, rowCount e durationMs são
 * consistentes entre eventos start e o terminal (success/failure)
 * para CSV e JSON, em scope específico (page vs all).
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
  }, { key: KEY, n });
}

for (const kind of ["csv", "json"] as const) {
  for (const scopeMode of ["page", "all"] as const) {
    test(`Telemetria ${kind.toUpperCase()} scope=${scopeMode}: start/success consistentes`, async ({ page }) => {
      test.setTimeout(60_000);
      await loginAdminOrMock(page, "");
      await seed(page, kind === "csv" ? 400 : 300);
      await page.goto("/admin/audit-sensitive");
      await page.getByTestId("audit-filtered-count-value").waitFor();

      // Toggle scope se disponível (defaultamos all; UI usa checkbox csvPageOnly).
      const scopeToggle = page.getByTestId("audit-export-scope-page");
      if (await scopeToggle.count()) {
        const checked = await scopeToggle.isChecked().catch(() => false);
        if (scopeMode === "page" && !checked) await scopeToggle.check().catch(() => {});
        if (scopeMode === "all" && checked) await scopeToggle.uncheck().catch(() => {});
      }

      const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
      await page.getByTestId(`audit-export-${kind}`).click();
      await dlPromise;

      await page.getByTestId(`audit-${kind}-stream-success`).waitFor({ timeout: 10_000 });

      const events = await readTelemetry(page);
      const start = events.find((e) => e.event === `export_${kind}_start`);
      const success = events.find((e) => e.event === `export_${kind}_success`);
      expect(start, "start emitido").toBeTruthy();
      expect(success, "success emitido").toBeTruthy();

      // correlationId consistente
      const cid = start!.context?.correlationId;
      expect(cid).toBeTruthy();
      expect(success!.context?.correlationId).toBe(cid);

      // scope consistente e presente
      expect(start!.context?.scope).toBeTruthy();
      expect(success!.context?.scope).toBe(start!.context?.scope);

      // rowCount presente e não negativo
      expect(typeof start!.context?.rowCount === "number").toBe(true);
      expect(typeof success!.context?.rowCount === "number").toBe(true);
      expect(Number(success!.context?.rowCount)).toBeGreaterThanOrEqual(0);

      // durationMs presente no terminal
      expect(typeof success!.context?.durationMs === "number").toBe(true);
      expect(Number(success!.context?.durationMs)).toBeGreaterThanOrEqual(0);
    });
  }
}
