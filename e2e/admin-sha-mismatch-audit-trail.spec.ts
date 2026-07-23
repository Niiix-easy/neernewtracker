/**
 * E2E: sha_mismatch → trilha de auditoria visível em /admin
 *
 * Para cada item mock com fase sha_mismatch:
 *  - aparece com badge "SHA divergente" na trilha /admin/offline-downloads
 *  - drawer expõe evento sha_mismatch com error_message
 *  - a mesma correlation também aparece na trilha /admin/audit-sensitive
 *    (filtrando por action "sha_mismatch")
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

const CIDS = ["exp_sha_A", "exp_sha_B", "exp_sha_C"];

function ev(cid: string, phase: string, extra: Record<string, unknown> = {}) {
  return {
    id: `${cid}-${phase}-${Math.random().toString(36).slice(2, 8)}`,
    correlation_id: cid,
    phase,
    status: phase === "sha_mismatch" ? "partial" : "success",
    started_at: new Date().toISOString(),
    format: "csv",
    actor_email: "admin@test",
    row_count: 100,
    pages_delivered: 3,
    pages_expected: 5,
    resumed_from_offset: null,
    bytes: 1024,
    error_message: phase === "sha_mismatch" ? "SHA-256 divergente" : null,
    ...extra,
  };
}

function group(cid: string, events: any[]) {
  return {
    correlationId: cid,
    latestPhase: events[0].phase,
    latestStatus: events[0].status,
    startedAt: events[events.length - 1].started_at,
    latestAt: events[0].started_at,
    format: "csv",
    actorEmail: "admin@test",
    eventCount: events.length,
    rowCount: 100,
    events,
  };
}

async function mockOfflineList(page: Page) {
  const groups = CIDS.map((cid) => group(cid, [ev(cid, "sha_mismatch"), ev(cid, "offline_started")]));
  await page.route(/_serverFn\/.*listOfflineDownloads/, (r: Route) =>
    r.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ result: { groups, total: groups.reduce((a, g) => a + g.events.length, 0) } }),
    }));
  await page.route(/_serverFn\/.*getOfflineCacheConfig/, (r: Route) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { ttlDays: 7, maxPages: 500 } }) }));
}

async function mockAuditTrail(page: Page) {
  const items = CIDS.map((cid) => ({
    id: `audit-${cid}`,
    actor_user_id: null,
    actor_email: "admin@test",
    action: "sha_mismatch",
    target_type: "offline_export",
    target_id: cid,
    correlation_id: cid,
    details: { correlationId: cid, phase: "sha_mismatch", error_message: "SHA-256 divergente" },
    created_at: new Date().toISOString(),
  }));
  await page.route(/_serverFn\/.*listAuditSensitive/, (r: Route) =>
    r.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ result: { items, total: items.length, page: 1, pageSize: 25 } }),
    }));
}

test.describe("sha_mismatch → trilha de auditoria", () => {
  test.beforeEach(async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);
    await mockOfflineList(page);
    await mockAuditTrail(page);
  });

  test("cada sha_mismatch aparece na tela de downloads e na trilha admin", async ({ page }) => {
    await page.goto("/admin/offline-downloads");

    for (const cid of CIDS) {
      const row = page.getByTestId(`trail-row-${cid}`);
      await expect(row).toBeVisible();
      await expect(page.getByTestId(`trail-phase-${cid}`)).toContainText(/SHA divergente/i);

      await row.click();
      await expect(page.getByTestId("drawer-events")).toContainText(/SHA-256 divergente/i);
      // Fecha o drawer clicando fora (Escape)
      await page.keyboard.press("Escape");
    }

    // Trilha em /admin/audit-sensitive expõe as mesmas correlations
    await page.goto("/admin/audit-sensitive");
    for (const cid of CIDS) {
      await expect(page.getByText(cid, { exact: false }).first()).toBeVisible();
    }
  });
});
