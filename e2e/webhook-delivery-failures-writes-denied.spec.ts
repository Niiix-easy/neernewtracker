/**
 * E2E: `webhook_notification_delivery_failures` é escrito exclusivamente por
 * workers backend (service_role, RLS bypassed). anon e authenticated não
 * conseguem INSERT/UPDATE/DELETE via Data API. Admins podem SELECT.
 *
 * (Referência ao finding `webhook_notification_delivery_failures_no_write_policy`.)
 */
import { test, expect } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

async function tryInsert(page: import("@playwright/test").Page) {
  return page.evaluate(async () => {
    const { supabase } = await import("/src/integrations/supabase/client.ts");
    const { data, error } = await supabase
      .from("webhook_notification_delivery_failures")
      .insert({
        provider: "e2e",
        endpoint: "https://example.test/x",
        error_message: "probe",
      })
      .select("id");
    return { rows: data?.length ?? 0, error: error?.message ?? null };
  });
}

async function tryUpdate(page: import("@playwright/test").Page) {
  return page.evaluate(async () => {
    const { supabase } = await import("/src/integrations/supabase/client.ts");
    const { data, error } = await supabase
      .from("webhook_notification_delivery_failures")
      .update({ error_message: "tampered" })
      .neq("id", "00000000-0000-0000-0000-000000000000")
      .select("id");
    return { rows: data?.length ?? 0, error: error?.message ?? null };
  });
}

test.describe("webhook_notification_delivery_failures writes denied", () => {
  test("anon: INSERT e UPDATE falham", async ({ page }) => {
    await page.goto("/");
    const ins = await tryInsert(page);
    const upd = await tryUpdate(page);
    expect(ins.rows).toBe(0);
    expect(ins.error).not.toBeNull();
    expect(upd.rows).toBe(0);
  });

  test("authenticated (não-admin): INSERT e UPDATE falham", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);
    await page.goto("/");
    const ins = await tryInsert(page);
    const upd = await tryUpdate(page);
    expect(ins.rows).toBe(0);
    expect(ins.error).not.toBeNull();
    expect(upd.rows).toBe(0);
  });
});
