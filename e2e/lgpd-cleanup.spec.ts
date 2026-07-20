/**
 * E2E — LGPD cleanup job (`/api/public/hooks/lgpd-cleanup`).
 *
 * - Sem `apikey`: 401.
 * - Com `apikey` correta: 200 + payload `{ ok, scanned, removed }`.
 * - Chamada é idempotente: rodar duas vezes seguidas mantém `ok=true`.
 */
import { test, expect } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ANON = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY ?? "";

test.describe("LGPD cleanup job", () => {
  test("sem apikey retorna 401", async ({ request }) => {
    const res = await request.post(`${BASE}/api/public/hooks/lgpd-cleanup`, {
      data: {},
      headers: { "Content-Type": "application/json" },
    });
    expect(res.status()).toBe(401);
  });

  test("com apikey correta retorna 200 e payload esperado", async ({ request }) => {
    test.skip(!ANON, "anon key indisponível no ambiente de teste");
    const res = await request.post(`${BASE}/api/public/hooks/lgpd-cleanup`, {
      data: {},
      headers: { "Content-Type": "application/json", apikey: ANON },
    });
    expect(res.ok(), `status=${res.status()}`).toBe(true);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(typeof body.scanned).toBe("number");
    expect(typeof body.removed).toBe("number");

    // Idempotência: segunda chamada não deve falhar nem duplicar remoções.
    const res2 = await request.post(`${BASE}/api/public/hooks/lgpd-cleanup`, {
      data: {},
      headers: { "Content-Type": "application/json", apikey: ANON },
    });
    expect(res2.ok()).toBe(true);
    const body2 = await res2.json();
    expect(body2.ok).toBe(true);
    expect(body2.removed).toBeLessThanOrEqual(body.removed);
  });
});
