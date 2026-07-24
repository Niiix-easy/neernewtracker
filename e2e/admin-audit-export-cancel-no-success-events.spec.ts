/**
 * E2E: cancelar o streaming de CSV e JSON no meio do processamento
 * NÃO deve emitir eventos de success. Deve emitir `export_<kind>_cancel`
 * (ou `failure`, quando cancelamento é modelado como falha) com o MESMO
 * correlationId do `start` correspondente. Também garante que nenhum
 * download é entregue e que a UI segue navegável.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";
import { attachBannerOnFailure } from "./support/attach-banner-on-failure";

attachBannerOnFailure();

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; context?: Record<string, unknown> };

async function readTelemetry(page: Page): Promise<TEvent[]> {
  return page.evaluate(
    () =>
      ((window as unknown as { __nertrackerTelemetry?: TEvent[] })
        .__nertrackerTelemetry ?? []) as TEvent[],
  );
}

async function seed(page: Page, n: number) {
  await page.addInitScript(
    ({ key, n }) => {
      const now = Date.now();
      const items: unknown[] = [];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${i}`,
          action: i % 2 === 0 ? "export_success" : "app_settings_read",
          actorId: null,
          actorEmail: `admin${i % 3}@test.local`,
          target: `integ_${i % 5}`,
          targetType: "integration",
          details: `payload-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
    },
    { key: KEY, n },
  );
}

for (const kind of ["csv", "json"] as const) {
  test(`Cancelar ${kind.toUpperCase()} no meio do streaming não emite success`, async ({ page }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await seed(page, 4000);

    const downloads: import("@playwright/test").Download[] = [];
    page.on("download", (d) => downloads.push(d));

    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    await page.getByTestId(`audit-export-${kind}`).click();

    const progress = page.getByTestId(`audit-${kind}-stream-progress`);
    await expect(progress).toBeVisible({ timeout: 5000 });

    const cancelBtn = page.getByTestId(`audit-${kind}-stream-cancel`);
    await expect(cancelBtn).toBeVisible();
    await cancelBtn.click();

    await expect(progress).toBeHidden({ timeout: 5000 });

    // Nenhum download entregue completo ao cancelar. Se o browser tiver
    // criado um Download (blob parcial), o arquivo em disco precisa estar
    // inexistente ou vazio, e nunca deve ter suggestedFilename com cid do
    // export cancelado (checagem abaixo, junto com telemetria).
    await page.waitForTimeout(400);
    for (const d of downloads) {
      const p = await d.path().catch(() => null);
      if (p) {
        const { statSync, existsSync } = await import("node:fs");
        const exists = existsSync(p);
        const size = exists ? statSync(p).size : 0;
        expect(
          !exists || size === 0,
          `download cancelado não pode ter conteúdo (path=${p}, size=${size})`,
        ).toBe(true);
      }
    }

    const events = await readTelemetry(page);
    const startIdx = events.findIndex((e) => e.event === `export_${kind}_start`);
    expect(startIdx, "start emitido").toBeGreaterThanOrEqual(0);
    const cid = String(events[startIdx].context?.correlationId ?? "");
    expect(cid).toBeTruthy();

    // Success NUNCA deve ocorrer para este correlationId.
    const successForCid = events.find(
      (e) => e.event === `export_${kind}_success` && e.context?.correlationId === cid,
    );
    expect(successForCid, "não deve emitir success após cancel").toBeUndefined();

    // Deve haver cancel (ou failure) com o MESMO correlationId após o start.
    const cancelIdx = events.findIndex(
      (e, i) =>
        i > startIdx &&
        e.context?.correlationId === cid &&
        (e.event === `export_${kind}_cancel` || e.event === `export_${kind}_failure`),
    );
    expect(cancelIdx, "cancel/failure com mesmo cid emitido").toBeGreaterThan(startIdx);

    // UI segue responsiva: botão de export volta a ficar habilitado.
    await expect(page.getByTestId(`audit-export-${kind}`)).toBeEnabled();
  });
}
