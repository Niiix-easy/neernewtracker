/**
 * E2E: /admin/offline-downloads
 *  - Retomada via correlation_id (deep-link ?correlation_id=)
 *  - Validação SHA (sha_mismatch aparece como fase e badge)
 *  - Atualização de status (concluído/falhou/retomado)
 *  - Export CSV/JSON da trilha respeitando filtros
 *  - Cache: contagem de páginas + purge granular com confirmação
 *  - Configuração: TTL/limite salvam e mensagem de limite aparece
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

const CID_A = "exp_test_resume_A";
const CID_B = "exp_test_resume_B";

function ev(cid: string, phase: string, extra: Record<string, unknown> = {}) {
  return {
    id: `${cid}-${phase}-${Math.random().toString(36).slice(2, 8)}`,
    correlation_id: cid,
    phase,
    status: phase === "offline_completed" ? "success"
      : phase === "offline_failed" ? "error"
      : phase === "offline_canceled" ? "canceled"
      : phase === "sha_mismatch" ? "partial" : "pending",
    started_at: new Date().toISOString(),
    format: "csv",
    actor_email: "admin@test",
    row_count: 100,
    pages_delivered: extra.pages_delivered ?? 3,
    pages_expected: 5,
    resumed_from_offset: extra.resumed_from_offset ?? null,
    bytes: 1024,
    error_message: extra.error_message ?? null,
    ...extra,
  };
}

function group(cid: string, latestPhase: string, events: any[]) {
  return {
    correlationId: cid,
    latestPhase,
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
  await page.route(/_serverFn\/.*setOfflineCacheConfig/, (r: Route) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { ok: true, config: { ttlDays: 7, maxPages: 500 }, previous: { ttlDays: 7, maxPages: 500 } } }) }));
}

test.describe("Offline downloads admin", () => {
  test.beforeEach(async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);
    await mockCfg(page);
  });

  test("retomada + sha_mismatch + status atualizado", async ({ page }) => {
    const groups = [
      group(CID_A, "offline_completed", [
        ev(CID_A, "offline_completed", { pages_delivered: 5 }),
        ev(CID_A, "offline_resumed", { resumed_from_offset: 100 }),
        ev(CID_A, "offline_started"),
      ]),
      group(CID_B, "sha_mismatch", [
        ev(CID_B, "sha_mismatch", { error_message: "SHA-256 divergente" }),
        ev(CID_B, "offline_started"),
      ]),
    ];
    await mockList(page, groups);

    // Deep-link com correlation_id
    await page.goto(`/admin/offline-downloads?correlation_id=${CID_A}`);
    await expect(page.getByTestId("filter-correlation")).toHaveValue(CID_A);
    await expect(page.getByTestId(`trail-row-${CID_A}`)).toBeVisible();
    await expect(page.getByTestId(`trail-phase-${CID_A}`)).toContainText("Concluído");
    await expect(page.getByTestId(`trail-phase-${CID_B}`)).toContainText("SHA divergente");

    // Drawer mostra evento de retomada
    await page.getByTestId(`trail-row-${CID_A}`).click();
    await expect(page.getByTestId("drawer-events")).toContainText("Retomado");
    await expect(page.getByTestId("drawer-events")).toContainText("100");
  });

  test("export CSV e JSON da trilha", async ({ page }) => {
    const groups = [group(CID_A, "offline_completed", [ev(CID_A, "offline_completed")])];
    await mockList(page, groups);
    await page.goto("/admin/offline-downloads");
    await expect(page.getByTestId(`trail-row-${CID_A}`)).toBeVisible();

    const [csv] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-trail-csv").click(),
    ]);
    expect(csv.suggestedFilename()).toMatch(/^offline-trail_.*\.csv$/);

    const [json] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-trail-json").click(),
    ]);
    expect(json.suggestedFilename()).toMatch(/^offline-trail_.*\.json$/);
  });

  test("cache: contagem de páginas, purge com confirmação e mensagem de limite", async ({ page }) => {
    await mockList(page, []);
    await page.goto("/admin/offline-downloads");

    // Semeia IndexedDB no contexto da página com maxPages baixo para forçar overLimit.
    await page.getByTestId("tab-cache").click();
    await page.evaluate(async () => {
      const mod = await import("/src/lib/offline-export-cache.ts");
      mod.configureCache({ maxPages: 2 });
      await mod.savePage({
        correlationId: "cid_seed_1", offset: 0, rows: [{}, {}, {}],
        storedAt: Date.now(), filterSignature: "sig1",
      });
      await mod.savePage({
        correlationId: "cid_seed_1", offset: 100, rows: [{}, {}],
        storedAt: Date.now(), filterSignature: "sig1",
      });
      await mod.savePage({
        correlationId: "cid_seed_2", offset: 0, rows: [{}],
        storedAt: Date.now(), filterSignature: "sig2",
      });
    });
    // Refresh cache panel
    await page.getByRole("button", { name: /Atualizar/ }).first().click();

    await expect(page.getByTestId("cache-row-cid_seed_1")).toBeVisible();
    await expect(page.getByTestId("cache-pages-cid_seed_1")).toHaveText("2");
    await expect(page.getByTestId("cache-pages-cid_seed_2")).toHaveText("1");
    await expect(page.getByTestId("cache-limit-warning")).toBeVisible();

    await page.getByTestId("purge-cid_seed_1").click();
    await expect(page.getByTestId("purge-confirm-pages")).toHaveText("2");
    // Dry-run first: nada deve ser apagado
    await page.getByTestId("purge-confirm").click();
    await expect(page.getByTestId("cache-row-cid_seed_1")).toBeVisible();

    // Agora executa de verdade (desmarca dry-run)
    await page.getByTestId("purge-cid_seed_1").click();
    await page.getByTestId("purge-dry-run").click();
    await page.getByTestId("purge-confirm").click();
    await expect(page.getByTestId("cache-row-cid_seed_1")).toHaveCount(0);
  });

  test("filtro por status + export XLSX", async ({ page }) => {
    const groups = [
      group(CID_A, "offline_completed", [ev(CID_A, "offline_completed")]),
      group(CID_B, "offline_failed", [ev(CID_B, "offline_failed", { error_message: "boom" })]),
    ];
    await mockList(page, groups);
    await page.goto("/admin/offline-downloads");

    await expect(page.getByTestId(`trail-row-${CID_A}`)).toBeVisible();
    await expect(page.getByTestId(`trail-row-${CID_B}`)).toBeVisible();

    // Filtrar por status=error (só CID_B)
    await page.getByTestId("filter-status").click();
    await page.getByRole("option", { name: "Error" }).click();
    await expect(page.getByTestId(`trail-row-${CID_A}`)).toHaveCount(0);
    await expect(page.getByTestId(`trail-row-${CID_B}`)).toBeVisible();

    const [xlsx] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("export-trail-xlsx").click(),
    ]);
    expect(xlsx.suggestedFilename()).toMatch(/^offline-trail_.*st-error.*\.xlsx$/);
  });

  test("config: salva TTL e limite", async ({ page }) => {
    await mockList(page, []);
    await page.goto("/admin/offline-downloads");
    await page.getByTestId("tab-config").click();
    await page.getByTestId("cfg-ttl-days").fill("14");
    await page.getByTestId("cfg-max-pages").fill("250");
    await page.getByTestId("cfg-save").click();
    await expect(page.getByText(/Configuração salva/i)).toBeVisible();
  });
});
