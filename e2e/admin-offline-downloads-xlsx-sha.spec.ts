/**
 * E2E: /admin/offline-downloads — exportação XLSX da trilha
 *  - Filtro combinado por correlation_id + status
 *  - Nome de arquivo reflete os filtros ativos
 *  - Itens com fase sha_mismatch NÃO expõem botão de redownload de dados
 *    (apenas aparecem na trilha para auditoria)
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

const CID_OK = "exp_xlsx_ok";
const CID_BAD = "exp_xlsx_sha";

function ev(cid: string, phase: string, extra: Record<string, unknown> = {}) {
  const status =
    phase === "offline_completed" ? "success" :
    phase === "offline_failed" ? "error" :
    phase === "offline_canceled" ? "canceled" :
    phase === "sha_mismatch" ? "partial" : "pending";
  return {
    id: `${cid}-${phase}-${Math.random().toString(36).slice(2, 8)}`,
    correlation_id: cid,
    phase,
    status,
    started_at: new Date().toISOString(),
    format: "csv",
    actor_email: "admin@test",
    row_count: 100,
    pages_delivered: 3,
    pages_expected: 5,
    resumed_from_offset: null,
    bytes: 1024,
    error_message: null,
    ...extra,
  };
}

function group(cid: string, phase: string, events: any[]) {
  return {
    correlationId: cid,
    latestPhase: phase,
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

async function mockList(page: Page, groups: any[]) {
  await page.route(/_serverFn\/.*listOfflineDownloads/, (r: Route) =>
    r.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ result: { groups, total: groups.reduce((a, g) => a + g.events.length, 0) } }),
    }));
}

async function mockCfg(page: Page) {
  await page.route(/_serverFn\/.*getOfflineCacheConfig/, (r: Route) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { ttlDays: 7, maxPages: 500 } }) }));
}

test.describe("Offline downloads · XLSX + sha_mismatch", () => {
  test.beforeEach(async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);
    await mockCfg(page);
  });

  test("XLSX respeita filtros correlation_id + status", async ({ page }) => {
    const groups = [
      group(CID_OK, "offline_completed", [ev(CID_OK, "offline_completed")]),
      group(CID_BAD, "sha_mismatch", [ev(CID_BAD, "sha_mismatch", { error_message: "SHA-256 divergente" })]),
    ];
    await mockList(page, groups);

    await page.goto(`/admin/offline-downloads?correlation_id=${CID_BAD}`);
    await expect(page.getByTestId("filter-correlation")).toHaveValue(CID_BAD);

    // Filtro por status=partial (sha_mismatch)
    await page.getByTestId("filter-status").click();
    await page.getByRole("option", { name: /Partial|Parcial/i }).click();

    await expect(page.getByTestId(`trail-row-${CID_BAD}`)).toBeVisible();
    await expect(page.getByTestId(`trail-row-${CID_OK}`)).toHaveCount(0);

    const [xlsx] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-trail-xlsx").click(),
    ]);
    const name = xlsx.suggestedFilename();
    expect(name).toMatch(/\.xlsx$/);
    expect(name).toContain(CID_BAD);
    expect(name.toLowerCase()).toMatch(/partial|st-partial/);
  });

  test("sha_mismatch não expõe botão de redownload de dados", async ({ page }) => {
    const groups = [
      group(CID_BAD, "sha_mismatch", [ev(CID_BAD, "sha_mismatch", { error_message: "SHA-256 divergente" })]),
    ];
    await mockList(page, groups);
    await page.goto("/admin/offline-downloads");

    await page.getByTestId(`trail-row-${CID_BAD}`).click();
    // Drawer abre e mostra evento; qualquer botão "Baixar novamente"/"Redownload" fica ausente
    await expect(page.getByTestId("drawer-events")).toContainText(/SHA-256 divergente/i);
    await expect(page.getByRole("button", { name: /Baixar novamente|Redownload|Rebaixar/i })).toHaveCount(0);
  });
});
