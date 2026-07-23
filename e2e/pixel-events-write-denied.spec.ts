/**
 * E2E: writes em `public.pixel_events` são bloqueadas para anon e authenticated.
 * O ingest legítimo passa pelo route `/api/public/pixel` (service_role no server);
 * escrita direta via Data API deve falhar por policy/GRANT em ambos os papéis.
 */
import { test, expect } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

async function tryInsert(page: import("@playwright/test").Page) {
  return page.evaluate(async () => {
    const { supabase } = await import("/src/integrations/supabase/client.ts");
    const { data, error } = await supabase
      .from("pixel_events")
      .insert({
        event_type: "e2e_probe",
        session_id: "e2e",
        payload: { probe: true },
      })
      .select("id");
    return { rows: data?.length ?? 0, error: error?.message ?? null, code: (error as { code?: string } | null)?.code ?? null };
  });
}

test.describe("pixel_events writes denied", () => {
  test("anon (sem sessão) não consegue INSERT", async ({ page }) => {
    await page.goto("/");
    const res = await tryInsert(page);
    expect(res.rows).toBe(0);
    expect(res.error, "insert anon deveria falhar").not.toBeNull();
  });

  test("authenticated (não-admin) não consegue INSERT", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);
    await page.goto("/");
    const res = await tryInsert(page);
    expect(res.rows).toBe(0);
    expect(res.error).not.toBeNull();
  });
});
