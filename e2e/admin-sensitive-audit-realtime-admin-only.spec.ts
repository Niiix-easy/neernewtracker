/**
 * E2E: `admin_sensitive_audit` está publicado no Realtime, mas RLS restringe
 * SELECT a admins via `has_role()`. Um usuário não-admin subscrito recebe
 * conjunto vazio ao ler a tabela e nenhum evento `postgres_changes` é entregue.
 *
 * (Referência ao finding `admin_sensitive_audit_realtime_exposure`.)
 */
import { test, expect } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

async function subscribeAndRead(
  page: import("@playwright/test").Page,
  windowMs: number,
): Promise<{ rows: number; events: number; error: string | null }> {
  return page.evaluate(async ({ windowMs }) => {
    const { supabase } = await import("/src/integrations/supabase/client.ts");
    let events = 0;
    const channel = supabase
      .channel("audit-e2e")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "admin_sensitive_audit" },
        () => { events += 1; },
      )
      .subscribe();
    await new Promise((r) => setTimeout(r, windowMs));
    const { data, error } = await supabase.from("admin_sensitive_audit").select("id").limit(50);
    await supabase.removeChannel(channel);
    return { rows: data?.length ?? 0, events, error: error?.message ?? null };
  }, { windowMs });
}

test.describe("admin_sensitive_audit Realtime is admin-only", () => {
  test("não-admin não lê linhas e não recebe eventos", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context);
    await seedMockSession(page);
    await page.goto("/");
    const res = await subscribeAndRead(page, 1500);
    expect(res.rows).toBe(0);
    expect(res.events).toBe(0);
    // A ausência de linhas é o comportamento correto sob RLS (não gera "denied").
    expect(res.error).toBeNull();
  });
});
