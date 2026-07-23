/**
 * E2E: /admin/audit-sensitive — filtros por correlation_id e sha_mismatch.
 *
 * Semeia entradas locais em `neertracker.admin.sensitive.log` e valida que
 * os novos filtros isolam corretamente os registros:
 *   - `audit-filter-correlation`: substring match sobre `details`.
 *   - `audit-filter-sha-only`: exibe apenas linhas com `sha_mismatch`.
 */
import { test, expect } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";

const seedEntries = [
  {
    id: "a1", createdAt: new Date().toISOString(),
    actorId: "u1", actorEmail: "admin@x.com",
    action: "export_csv", route: "/admin/offline-downloads",
    target: "offline_export", details: "phase=offline_completed correlation_id=exp_sha_KEEP_ok",
  },
  {
    id: "a2", createdAt: new Date().toISOString(),
    actorId: "u1", actorEmail: "admin@x.com",
    action: "export_csv", route: "/admin/offline-downloads",
    target: "offline_export", details: "phase=sha_mismatch correlation_id=exp_sha_KEEP_bad",
  },
  {
    id: "a3", createdAt: new Date().toISOString(),
    actorId: "u1", actorEmail: "admin@x.com",
    action: "export_json", route: "/admin/export-history",
    target: "audit_log", details: "phase=offline_completed correlation_id=exp_other_zzz",
  },
];

test.describe("Audit sensitive filters — correlation_id + sha_mismatch", () => {
  test("filtra por correlation_id e por sha_mismatch", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);

    // Semeia o localStorage antes da rota carregar suas entries do Cloud.
    await page.addInitScript((payload) => {
      try { window.localStorage.setItem(payload.key, payload.data); } catch { /* noop */ }
      // Flag para inibir backfill Cloud durante o teste.
      try { window.localStorage.setItem("neertracker.admin.sensitive.backfill.v1", "1"); } catch { /* noop */ }
    }, { key: KEY, data: JSON.stringify(seedEntries) });

    await page.goto("/admin/audit-sensitive");

    // Filtro por correlation_id → 2 linhas (KEEP_ok + KEEP_bad).
    await page.getByTestId("audit-filter-correlation").fill("KEEP");
    await expect(page.getByText("exp_sha_KEEP_ok")).toBeVisible();
    await expect(page.getByText("exp_sha_KEEP_bad")).toBeVisible();
    await expect(page.getByText("exp_other_zzz")).toHaveCount(0);

    // Ativa filtro "só sha_mismatch" → apenas 1 linha.
    await page.getByTestId("audit-filter-sha-only").click();
    await expect(page.getByText("exp_sha_KEEP_bad")).toBeVisible();
    await expect(page.getByText("exp_sha_KEEP_ok")).toHaveCount(0);

    // Limpa filtros → todas voltam a aparecer.
    await page.getByRole("button", { name: /Limpar filtros/i }).click();
    await expect(page.getByText("exp_sha_KEEP_ok")).toBeVisible();
    await expect(page.getByText("exp_sha_KEEP_bad")).toBeVisible();
    await expect(page.getByText("exp_other_zzz")).toBeVisible();
  });
});
