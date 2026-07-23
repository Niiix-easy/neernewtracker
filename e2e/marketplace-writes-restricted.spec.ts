/**
 * E2E: writes em `public.marketplace_products` (e tabelas correlatas do
 * marketplace) rejeitam tentativas de anon e não-admin. Escrita real acontece
 * exclusivamente via jobs de sync no backend (service_role).
 */
import { test, expect } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

type InsertResult = { rows: number; error: string | null };

async function tryInsertProduct(page: import("@playwright/test").Page): Promise<InsertResult> {
  return page.evaluate(async () => {
    const { supabase } = await import("/src/integrations/supabase/client.ts");
    const { data, error } = await supabase
      .from("marketplace_products")
      .insert({
        external_id: `e2e-${Date.now()}`,
        platform: "mercado_livre",
        title: "E2E probe",
      })
      .select("id");
    return { rows: data?.length ?? 0, error: error?.message ?? null };
  });
}

async function tryInsertSyncRun(page: import("@playwright/test").Page): Promise<InsertResult> {
  return page.evaluate(async () => {
    const { supabase } = await import("/src/integrations/supabase/client.ts");
    const { data, error } = await supabase
      .from("marketplace_sync_runs")
      .insert({ platform: "mercado_livre", status: "queued" })
      .select("id");
    return { rows: data?.length ?? 0, error: error?.message ?? null };
  });
}

test.describe("marketplace writes restricted", () => {
  test("anon não consegue inserir em marketplace_products", async ({ page }) => {
    await page.goto("/");
    const res = await tryInsertProduct(page);
    expect(res.rows).toBe(0);
    expect(res.error).not.toBeNull();
  });

  test("authenticated (não-admin) não consegue inserir em marketplace_products", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);
    await page.goto("/");
    const res = await tryInsertProduct(page);
    expect(res.rows).toBe(0);
    expect(res.error).not.toBeNull();
  });

  test("anon não consegue inserir em marketplace_sync_runs", async ({ page }) => {
    await page.goto("/");
    const res = await tryInsertSyncRun(page);
    expect(res.rows).toBe(0);
    expect(res.error).not.toBeNull();
  });
});
