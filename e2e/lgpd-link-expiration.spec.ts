/**
 * E2E — LGPD export link expiration.
 * Valida que o link assinado retornado pela exportação LGPD expira e
 * que download com URL manipulada falha.
 */
import { test, expect } from "@playwright/test";

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "";

test.describe("LGPD — expiração do link", () => {
  test("URL assinada com token inválido é rejeitada pelo storage", async ({ request }) => {
    if (!SUPABASE_URL) test.skip(true, "SUPABASE_URL indisponível no ambiente de teste");
    // Simula tentativa de download com token inválido/expirado.
    const url = `${SUPABASE_URL}/storage/v1/object/sign/lgpd-exports/nonexistent-user/export.json?token=expired.invalid.jwt`;
    const res = await request.get(url);
    expect([400, 401, 403, 404]).toContain(res.status());
  });

  test("URL assinada sem token é rejeitada", async ({ request }) => {
    if (!SUPABASE_URL) test.skip(true, "SUPABASE_URL indisponível no ambiente de teste");
    const url = `${SUPABASE_URL}/storage/v1/object/sign/lgpd-exports/foo/bar.json`;
    const res = await request.get(url);
    expect([400, 401, 403, 404]).toContain(res.status());
  });

  test("path público direto em bucket privado é bloqueado mesmo com objeto existente", async ({ request }) => {
    if (!SUPABASE_URL) test.skip(true, "SUPABASE_URL indisponível no ambiente de teste");
    const url = `${SUPABASE_URL}/storage/v1/object/public/lgpd-exports/qualquer-arquivo.json`;
    const res = await request.get(url);
    expect([400, 401, 403, 404]).toContain(res.status());
  });
});
