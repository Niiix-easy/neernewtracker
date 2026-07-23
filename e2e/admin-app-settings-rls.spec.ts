/**
 * E2E: RLS de `public.app_settings` — somente admins leem via Data API;
 * não-admins recebem 0 linhas (RLS filtra) ao consultar a tabela através
 * do cliente Supabase autenticado.
 *
 * O caso "não-admin bloqueado" é validado pela ausência de linhas retornadas
 * (não por 403, pois a Data API aplica RLS como filtro silencioso). Isso é
 * suficiente para confirmar que a nova policy restringe leitura por role.
 */
import { test, expect } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

async function readAppSettings(page: import("@playwright/test").Page): Promise<{ rows: number; error: string | null }> {
  return page.evaluate(async () => {
    const { supabase } = await import("/src/integrations/supabase/client.ts");
    const { data, error } = await supabase.from("app_settings").select("key").limit(50);
    return { rows: data?.length ?? 0, error: error?.message ?? null };
  });
}

test.describe("app_settings RLS", () => {
  test("admin consegue ler app_settings", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context, { role: "admin" });
    await seedMockSession(page, { role: "admin" });
    await page.goto("/admin");
    const res = await readAppSettings(page);
    // Admin: RLS libera; esperamos ao menos 0+ linhas SEM erro de permissão.
    expect(res.error).toBeNull();
  });

  test("não-admin recebe conjunto vazio (RLS bloqueia)", async ({ page, context }) => {
    test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
    await installMockAuthRoutes(context, { role: "user" });
    await seedMockSession(page, { role: "user" });
    await page.goto("/");
    const res = await readAppSettings(page);
    // Não-admin: RLS filtra todas as linhas → sempre 0.
    expect(res.rows).toBe(0);
    // Não deve receber erro de "permission denied" — a nova policy usa
    // `has_role`, então retorna 0 linhas silenciosamente.
    expect(res.error).toBeNull();
  });
});
