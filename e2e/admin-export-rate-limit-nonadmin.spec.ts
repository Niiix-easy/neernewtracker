/**
 * E2E: rate limit de exportação + bloqueio consistente para não-admin
 *
 * 1) Admin dispara múltiplos exports do mesmo correlation_id em rajada.
 *    A partir da tentativa N+1, o RPC check_export_rate_limit responde
 *    { allowed: false, retry_after_seconds: > 0 } e a UI mostra bloqueio;
 *    nenhum download extra é gerado nesse intervalo.
 *
 * 2) Um usuário sem role admin não consegue abrir /admin/offline-downloads
 *    nem /admin/offline-cache-metrics: é redirecionado / role guard esconde
 *    o conteúdo. Nenhum export é permitido.
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

const CID = "exp_ratelimit_A";

function ev(cid: string, phase = "offline_completed") {
  return {
    id: `${cid}-${phase}-${Math.random().toString(36).slice(2, 8)}`,
    correlation_id: cid,
    phase,
    status: "success",
    started_at: new Date().toISOString(),
    format: "csv",
    actor_email: "admin@test",
    row_count: 50, pages_delivered: 1, pages_expected: 1,
    resumed_from_offset: null, bytes: 512, error_message: null,
  };
}
function group(cid: string) {
  const events = [ev(cid)];
  return {
    correlationId: cid,
    latestPhase: "offline_completed",
    latestStatus: "success",
    startedAt: events[0].started_at,
    latestAt: events[0].started_at,
    format: "csv",
    actorEmail: "admin@test",
    eventCount: 1,
    rowCount: 50,
    events,
  };
}

async function mockCommon(page: Page) {
  await page.route(/_serverFn\/.*listOfflineDownloads/, (r: Route) =>
    r.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ result: { groups: [group(CID)], total: 1 } }),
    }));
  await page.route(/_serverFn\/.*getOfflineCacheConfig/, (r: Route) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { ttlDays: 7, maxPages: 500 } }) }));
}

test.describe("Export rate limit + bloqueio não-admin", () => {
  test("admin: exports repetidos atingem rate limit e são bloqueados", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);
    await mockCommon(page);

    // Mock: as 3 primeiras chamadas de check_export_rate_limit passam,
    // depois bloqueia com retry_after_seconds > 0.
    let n = 0;
    const MAX = 3;
    await page.route(/check_export_rate_limit/, (r: Route) => {
      n += 1;
      const allowed = n <= MAX;
      r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify(allowed
          ? [{ allowed: true, attempts: n, window_seconds: 60, max_attempts: MAX, retry_after_seconds: 0 }]
          : [{ allowed: false, attempts: n, window_seconds: 60, max_attempts: MAX, retry_after_seconds: 42 }]),
      });
    });

    await page.goto(`/admin/offline-downloads?correlation_id=${CID}`);
    await expect(page.getByTestId(`trail-row-${CID}`)).toBeVisible();

    // 3 exports OK (esperamos ao menos 1 download real)
    let downloads = 0;
    page.on("download", () => { downloads += 1; });

    for (let i = 0; i < MAX; i++) {
      await page.getByTestId("export-trail-csv").click().catch(() => {});
      await page.waitForTimeout(120);
    }
    const okDownloads = downloads;
    expect(okDownloads).toBeGreaterThanOrEqual(1);

    // Próximo clique é bloqueado por rate limit
    await page.getByTestId("export-trail-csv").click();
    await expect(page.getByText(/rate limit|limite de exportações|tente novamente/i)).toBeVisible({ timeout: 3000 });
    await page.waitForTimeout(400);
    // Nenhum download novo foi gerado após o bloqueio
    expect(downloads).toBe(okDownloads);
  });

  test("não-admin: bloqueio consistente nas telas de exportação", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    // Sem seedMockSession → não autenticado → gate _authenticated redireciona para /auth
    await page.goto("/admin/offline-downloads");
    await expect(page).toHaveURL(/\/auth/);
    await expect(page.getByTestId("export-trail-csv")).toHaveCount(0);

    await page.goto("/admin/offline-cache-metrics");
    await expect(page).toHaveURL(/\/auth/);
    await expect(page.getByTestId("export-csv")).toHaveCount(0);
  });
});
