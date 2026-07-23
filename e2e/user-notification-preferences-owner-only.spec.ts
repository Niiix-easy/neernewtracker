/**
 * E2E: apenas o dono acessa `user_notification_preferences`. Não-donos não
 * conseguem SELECT/UPDATE/DELETE nas preferências alheias — RLS filtra
 * linhas silenciosamente. anon nem passa do GRANT.
 *
 * (Referência ao finding `user_notification_preferences_no_admin_delete_needed`.)
 */
import { test, expect } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

const OTHER_USER = "00000000-0000-0000-0000-000000000042";

test.describe("user_notification_preferences owner-only", () => {
  test("anon é bloqueado por policy/GRANT", async ({ page }) => {
    await page.goto("/");
    const res = await page.evaluate(async () => {
      const { supabase } = await import("/src/integrations/supabase/client.ts");
      const s = await supabase.from("user_notification_preferences").select("user_id").limit(1);
      const d = await supabase
        .from("user_notification_preferences")
        .delete()
        .neq("user_id", "00000000-0000-0000-0000-000000000000")
        .select("user_id");
      return {
        readRows: s.data?.length ?? 0,
        readErr: s.error?.message ?? null,
        deleteRows: d.data?.length ?? 0,
        deleteErr: d.error?.message ?? null,
      };
    });
    expect(res.readRows).toBe(0);
    expect(res.deleteRows).toBe(0);
    // anon: espera erro OU 0 linhas — ambos indicam bloqueio efetivo.
    expect(res.deleteRows === 0).toBe(true);
  });

  test("authenticated não consegue mexer em preferências de terceiros", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);
    await page.goto("/");
    const res = await page.evaluate(async (otherId) => {
      const { supabase } = await import("/src/integrations/supabase/client.ts");
      const s = await supabase
        .from("user_notification_preferences")
        .select("user_id")
        .eq("user_id", otherId);
      const u = await supabase
        .from("user_notification_preferences")
        .update({ email_enabled: false })
        .eq("user_id", otherId)
        .select("user_id");
      const d = await supabase
        .from("user_notification_preferences")
        .delete()
        .eq("user_id", otherId)
        .select("user_id");
      return {
        readOther: s.data?.length ?? 0,
        updateOther: u.data?.length ?? 0,
        deleteOther: d.data?.length ?? 0,
      };
    }, OTHER_USER);
    // RLS bloqueia leituras e escritas cruzadas → 0 linhas em cada operação.
    expect(res.readOther).toBe(0);
    expect(res.updateOther).toBe(0);
    expect(res.deleteOther).toBe(0);
  });
});
