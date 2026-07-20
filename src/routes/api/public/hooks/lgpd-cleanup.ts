/**
 * `/api/public/hooks/lgpd-cleanup` — job de limpeza de exports LGPD expirados.
 *
 * - Removido do bucket `lgpd-exports` todo objeto associado a
 *   `lgpd_requests.status = 'ready'` com `download_expires_at < now()`.
 * - Marca a solicitação como `expired`.
 * - Registra uma linha em `lgpd_cleanup_runs` para auditoria.
 *
 * Autenticado via `apikey` = Supabase anon/publishable key.
 */
import { createFileRoute } from "@tanstack/react-router";

const ANON = process.env.SUPABASE_PUBLISHABLE_KEY;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export const Route = createFileRoute("/api/public/hooks/lgpd-cleanup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey") ?? request.headers.get("x-apikey");
        if (!ANON || !apikey || apikey !== ANON) {
          return json(401, { ok: false, error: "unauthorized" });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const nowIso = new Date().toISOString();

        let scanned = 0;
        let removed = 0;
        let expiredIds: string[] = [];
        let ok = true;
        let errorMsg: string | null = null;

        try {
          const { data: expired, error } = await supabaseAdmin
            .from("lgpd_requests")
            .select("id, user_id, storage_path")
            .eq("kind", "export")
            .eq("status", "ready")
            .lt("download_expires_at", nowIso)
            .limit(500);
          if (error) throw new Error(error.message);

          scanned = expired?.length ?? 0;
          const paths = (expired ?? [])
            .map((r) => r.storage_path)
            .filter((p): p is string => typeof p === "string" && p.length > 0);

          if (paths.length) {
            const { data: rm, error: rmErr } = await supabaseAdmin.storage
              .from("lgpd-exports")
              .remove(paths);
            if (rmErr) throw new Error(rmErr.message);
            removed = rm?.length ?? paths.length;
          }

          expiredIds = (expired ?? []).map((r) => r.id);
          if (expiredIds.length) {
            const { error: upErr } = await supabaseAdmin
              .from("lgpd_requests")
              .update({ status: "expired" })
              .in("id", expiredIds);
            if (upErr) throw new Error(upErr.message);
          }
        } catch (e) {
          ok = false;
          errorMsg = e instanceof Error ? e.message : String(e);
        }

        // audit trail (nunca aborta a resposta)
        try {
          await supabaseAdmin.from("lgpd_cleanup_runs").insert({
            scanned,
            removed,
            expired_ids: expiredIds,
            ok,
            error: errorMsg,
          });
        } catch { /* noop */ }

        if (!ok) return json(500, { ok, error: errorMsg, scanned, removed });
        return json(200, { ok, scanned, removed, expiredIds, at: nowIso });
      },
    },
  },
});
