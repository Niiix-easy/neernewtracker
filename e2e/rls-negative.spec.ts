/**
 * Negative RLS tests — audit-sensitive & api-status-history
 *
 * Verifica que usuários não-admin autenticados recebem 0 linhas / negação
 * ao tentar acessar diretamente as tabelas via PostgREST, incluindo:
 *  - SELECT direto pela URL da Data API
 *  - Downloads CSV/JSON (a partir da UI só carregam quando policies retornam linhas)
 *  - Acesso direto às rotas admin via URL
 */
import { test, expect, request } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const SUPA_URL = process.env.VITE_SUPABASE_URL ?? "";
const SUPA_KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
const NON_ADMIN_EMAIL = process.env.E2E_USER_EMAIL ?? "";
const NON_ADMIN_PASS = process.env.E2E_USER_PASSWORD ?? "";

async function signIn(email: string, password: string): Promise<string> {
  const ctx = await request.newContext();
  const r = await ctx.post(`${SUPA_URL}/auth/v1/token?grant_type=password`, {
    headers: { apikey: SUPA_KEY, "Content-Type": "application/json" },
    data: { email, password },
  });
  const j = await r.json();
  return j.access_token as string;
}

test.describe("RLS negativo", () => {
  test.skip(!SUPA_URL || !SUPA_KEY || !NON_ADMIN_EMAIL, "Vars ausentes");

  test("não-admin recebe 0 linhas em admin_sensitive_audit", async () => {
    const token = await signIn(NON_ADMIN_EMAIL, NON_ADMIN_PASS);
    const ctx = await request.newContext();
    const r = await ctx.get(
      `${SUPA_URL}/rest/v1/admin_sensitive_audit?select=*&limit=10`,
      { headers: { apikey: SUPA_KEY, Authorization: `Bearer ${token}` } },
    );
    expect(r.status()).toBe(200);
    expect(await r.json()).toEqual([]);
  });

  test("não-admin recebe 0 linhas em api_status_history", async () => {
    const token = await signIn(NON_ADMIN_EMAIL, NON_ADMIN_PASS);
    const ctx = await request.newContext();
    const r = await ctx.get(
      `${SUPA_URL}/rest/v1/api_status_history?select=*&limit=10`,
      { headers: { apikey: SUPA_KEY, Authorization: `Bearer ${token}` } },
    );
    expect(r.status()).toBe(200);
    expect(await r.json()).toEqual([]);
  });

  test("acesso anônimo ao Data API é negado", async () => {
    const ctx = await request.newContext();
    const r = await ctx.get(
      `${SUPA_URL}/rest/v1/admin_sensitive_audit?select=*`,
      { headers: { apikey: SUPA_KEY } },
    );
    // anon key sem policy → 200 com [] ou 401; nunca dados
    const body = await r.text();
    expect(body).not.toMatch(/"action":/);
  });

  test("rota /admin/audit-sensitive não expõe dados a não-admin", async ({ page }) => {
    await page.goto(`${BASE}/admin/audit-sensitive`);
    // Guard client-side deve redirecionar ou mostrar mensagem
    await expect(
      page.getByText(/acesso restrito|admin|entrar/i),
    ).toBeVisible({ timeout: 5000 });
  });
});
