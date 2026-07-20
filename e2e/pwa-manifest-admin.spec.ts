import { test, expect } from "@playwright/test";

/**
 * E2E — pwa_settings:
 * 1. Anônimo NÃO consegue ler pwa_settings via Data API (RLS bloqueia).
 * 2. Após admin atualizar nome/ícone via /admin/pwa-settings, o manifesto
 *    público em /api/public/pwa-manifest reflete os novos metadados.
 */

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? "";
const ANON = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "";

test("anônimo não consegue ler pwa_settings", async ({ request }) => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/pwa_settings?select=*`, {
    headers: { apikey: ANON, Authorization: `Bearer ${ANON}` },
  });
  if (res.ok()) {
    const body = await res.json();
    expect(Array.isArray(body) ? body.length : 0).toBe(0);
  } else {
    expect([401, 403]).toContain(res.status());
  }
});

test("manifesto reflete nome/ícone definidos pelo admin", async ({ page, request }) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASS, "requer E2E_ADMIN_EMAIL/PASS");

  const unique = `NerTracker ${Date.now().toString().slice(-6)}`;
  const iconPngBase64 =
    // 1x1 PNG verde
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgAAIAAAUAAeImBZsAAAAASUVORK5CYII=";

  await page.goto("/auth");
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha|password/i).fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar|sign in/i }).click();
  await page.waitForURL(/\/resumo|\/admin|\/$/, { timeout: 10_000 });

  await page.goto("/admin/pwa-settings");
  await page.getByLabel(/nome/i).first().fill(unique);
  // Preenche URL do ícone (data URL é aceito pelo schema)
  const iconField = page.getByLabel(/ícone|icon/i).first();
  await iconField.fill(iconPngBase64);
  await page.getByRole("button", { name: /salvar|save/i }).click();
  await expect(page.getByText(/salv/i).first()).toBeVisible({ timeout: 5_000 });

  // Manifesto público — cache-bust
  const res = await request.get(`/api/public/pwa-manifest?ts=${Date.now()}`);
  expect(res.ok()).toBeTruthy();
  const manifest = await res.json();
  expect(manifest.name).toBe(unique);
  expect(manifest.icons?.[0]?.src).toBe(iconPngBase64);
});
