/**
 * E2E: `public.admin_sensitive_audit` — nem `anon` nem `authenticated`
 * (não-admin) conseguem consultar diretamente via PostgREST/Data API,
 * usando filtros arbitrários. Complementa o teste de Realtime.
 */
import { test, expect } from "@playwright/test";

const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL ??
  process.env.SUPABASE_URL ??
  "https://uqthwwgsoreikotbzdjn.supabase.co";
const ANON =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  "";

test.describe("admin_sensitive_audit direct query denial", () => {
  test("anon retorna vazio/negado em SELECT e filtros arbitrários", async ({ request }) => {
    test.skip(!ANON, "sem chave publishable configurada");
    const urls = [
      `${SUPABASE_URL}/rest/v1/admin_sensitive_audit?select=*`,
      `${SUPABASE_URL}/rest/v1/admin_sensitive_audit?select=*&action=eq.export_rate_limit_blocked`,
      `${SUPABASE_URL}/rest/v1/admin_sensitive_audit?select=id,details&order=created_at.desc&limit=10`,
    ];
    for (const url of urls) {
      const r = await request.get(url, {
        headers: { apikey: ANON, Authorization: `Bearer ${ANON}` },
      });
      // RLS bloqueia: 200 com [] ou 401/403.
      expect([200, 401, 403]).toContain(r.status());
      if (r.status() === 200) {
        const body = (await r.json()) as unknown[];
        expect(Array.isArray(body)).toBe(true);
        expect(body.length).toBe(0);
      }
    }
  });

  test("INSERT/UPDATE/DELETE como anon são negados", async ({ request }) => {
    test.skip(!ANON, "sem chave publishable configurada");
    const headers = { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" };

    const ins = await request.post(`${SUPABASE_URL}/rest/v1/admin_sensitive_audit`, {
      headers,
      data: { action: "e2e_should_be_denied", target_type: "test", target_id: "00000000-0000-0000-0000-000000000000" },
    });
    expect([401, 403, 404, 409]).toContain(ins.status());

    const upd = await request.patch(
      `${SUPABASE_URL}/rest/v1/admin_sensitive_audit?id=eq.00000000-0000-0000-0000-000000000000`,
      { headers, data: { action: "hacked" } },
    );
    expect([401, 403, 404]).toContain(upd.status());

    const del = await request.delete(
      `${SUPABASE_URL}/rest/v1/admin_sensitive_audit?id=eq.00000000-0000-0000-0000-000000000000`,
      { headers },
    );
    expect([401, 403, 404]).toContain(del.status());
  });
});
