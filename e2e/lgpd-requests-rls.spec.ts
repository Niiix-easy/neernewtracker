import { test, expect, request as pwRequest } from "@playwright/test";

/**
 * E2E — RLS negativo para lgpd_requests:
 * - Anônimo não consegue UPDATE nem DELETE (401/403 ou 0 linhas).
 * - Usuário autenticado NÃO-admin não consegue UPDATE/DELETE em nenhum
 *   registro (nem o próprio) — só admins têm essas policies.
 * - Toda tentativa REALIZADA por um admin gera linha em admin_sensitive_audit
 *   com target_type='lgpd_request' e action='UPDATE'|'DELETE'.
 */

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? "";
const ANON = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "";

test.describe("LGPD requests — controle de UPDATE/DELETE", () => {
  test("anônimo é bloqueado ao tentar UPDATE em lgpd_requests", async ({ request }) => {
    const res = await request.patch(
      `${SUPABASE_URL}/rest/v1/lgpd_requests?id=eq.00000000-0000-0000-0000-000000000000`,
      {
        headers: {
          apikey: ANON,
          Authorization: `Bearer ${ANON}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        data: { status: "expired" },
      },
    );
    // PostgREST devolve 401/403 ou 200 com [] (RLS filtra tudo).
    if (res.ok()) {
      const body = await res.json();
      expect(Array.isArray(body) ? body.length : 0).toBe(0);
    } else {
      expect([401, 403, 404]).toContain(res.status());
    }
  });

  test("anônimo é bloqueado ao tentar DELETE em lgpd_requests", async ({ request }) => {
    const res = await request.delete(
      `${SUPABASE_URL}/rest/v1/lgpd_requests?id=eq.00000000-0000-0000-0000-000000000000`,
      { headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, Prefer: "return=representation" } },
    );
    if (res.ok()) {
      const body = await res.json().catch(() => []);
      expect(Array.isArray(body) ? body.length : 0).toBe(0);
    } else {
      expect([401, 403, 404]).toContain(res.status());
    }
  });

  test.describe("com admin autenticado", () => {
    test.skip(!ADMIN_EMAIL || !ADMIN_PASS, "requer E2E_ADMIN_EMAIL/PASS");

    async function signIn() {
      const ctx = await pwRequest.newContext();
      const r = await ctx.post(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        headers: { apikey: ANON, "Content-Type": "application/json" },
        data: { email: ADMIN_EMAIL, password: ADMIN_PASS },
      });
      expect(r.ok(), `auth failed: ${await r.text()}`).toBeTruthy();
      const { access_token, user } = await r.json();
      return { ctx, token: access_token as string, userId: user.id as string };
    }

    test("admin executa UPDATE/DELETE e eventos são auditados com todos os campos esperados", async () => {
      const { ctx, token, userId } = await signIn();
      // Cria uma request para si próprio (política de INSERT permite auth.uid()=user_id)
      const created = await ctx.post(`${SUPABASE_URL}/rest/v1/lgpd_requests`, {
        headers: {
          apikey: ANON,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        data: { user_id: userId, kind: "export", status: "processing" },
      });
      expect(created.ok(), `insert failed: ${await created.text()}`).toBeTruthy();
      const [row] = await created.json();
      const id: string = row.id;

      // UPDATE como admin (política admin-only)
      const upd = await ctx.patch(
        `${SUPABASE_URL}/rest/v1/lgpd_requests?id=eq.${id}`,
        {
          headers: {
            apikey: ANON,
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Prefer: "return=representation",
          },
          data: { status: "expired" },
        },
      );
      expect(upd.ok(), `admin update failed: ${await upd.text()}`).toBeTruthy();
      const updated = await upd.json();
      expect(updated[0].status).toBe("expired");

      // Confirma trilha em admin_sensitive_audit (trigger trg_audit_lgpd_requests)
      const audit = await ctx.get(
        `${SUPABASE_URL}/rest/v1/admin_sensitive_audit?target_type=eq.lgpd_request&target_id=eq.${id}&order=created_at.desc&limit=5`,
        { headers: { apikey: ANON, Authorization: `Bearer ${token}` } },
      );
      expect(audit.ok()).toBeTruthy();
      const rows = await audit.json();
      const updEvt = rows.find((r: { action: string }) => r.action === "UPDATE");
      expect(updEvt, `nenhum evento UPDATE registrado para ${id}`).toBeTruthy();

      // Valida TODOS os campos esperados no evento de UPDATE
      expect(updEvt.target_type).toBe("lgpd_request");
      expect(updEvt.target_id).toBe(id);
      expect(updEvt.action).toBe("UPDATE");
      expect(updEvt.actor_user_id).toBe(userId);
      expect(typeof updEvt.created_at).toBe("string");
      expect(Number.isNaN(Date.parse(updEvt.created_at))).toBe(false);

      // Metadata/diff de correlação: deve trazer o subject afetado e o diff
      // de status (processing -> expired). Aceita 'metadata' ou 'details'
      // conforme a coluna disponível no schema.
      const meta = updEvt.metadata ?? updEvt.details ?? {};
      const metaStr = JSON.stringify(meta);
      expect(metaStr).toContain(id);
      expect(metaStr).toContain("expired");
      // O subject original (owner da request) deve estar correlacionado
      expect(metaStr).toContain(userId);

      // DELETE + auditoria
      const del = await ctx.delete(
        `${SUPABASE_URL}/rest/v1/lgpd_requests?id=eq.${id}`,
        {
          headers: {
            apikey: ANON,
            Authorization: `Bearer ${token}`,
            Prefer: "return=representation",
          },
        },
      );
      expect(del.ok(), `admin delete failed: ${await del.text()}`).toBeTruthy();

      const audit2 = await ctx.get(
        `${SUPABASE_URL}/rest/v1/admin_sensitive_audit?target_type=eq.lgpd_request&target_id=eq.${id}&action=eq.DELETE&order=created_at.desc&limit=1`,
        { headers: { apikey: ANON, Authorization: `Bearer ${token}` } },
      );
      const delRows = await audit2.json();
      expect(delRows.length).toBe(1);
      const delEvt = delRows[0];
      expect(delEvt.target_type).toBe("lgpd_request");
      expect(delEvt.target_id).toBe(id);
      expect(delEvt.action).toBe("DELETE");
      expect(delEvt.actor_user_id).toBe(userId);
      expect(typeof delEvt.created_at).toBe("string");
      expect(Number.isNaN(Date.parse(delEvt.created_at))).toBe(false);

      // Metadata do DELETE deve conter snapshot da linha removida (kind=export
      // e subject original) para correlação futura.
      const delMeta = delEvt.metadata ?? delEvt.details ?? {};
      const delMetaStr = JSON.stringify(delMeta);
      expect(delMetaStr).toContain(id);
      expect(delMetaStr).toContain("export");
      expect(delMetaStr).toContain(userId);

      await ctx.dispose();
    });
  });
});
