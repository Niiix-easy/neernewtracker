/**
 * `/api/public/hooks/lgpd-cleanup` — job de limpeza de exports LGPD expirados.
 *
 * - Removido do bucket `lgpd-exports` todo objeto associado a
 *   `lgpd_requests.status = 'ready'` com `download_expires_at < now()`.
 * - Marca a solicitação como `expired`.
 *
 * Autenticado via `apikey` = Supabase anon/publishable key (mesma
 * convenção usada pelos demais jobs `pg_cron`).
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

        const { data: expired, error } = await supabaseAdmin
          .from("lgpd_requests")
          .select("id, user_id, storage_path")
          .eq("kind", "export")
          .eq("status", "ready")
          .lt("download_expires_at", nowIso)
          .limit(500);
        if (error) return json(500, { ok: false, error: error.message });

        const paths = (expired ?? [])
          .map((r) => r.storage_path)
          .filter((p): p is string => typeof p === "string" && p.length > 0);

        let removed = 0;
        if (paths.length) {
          const { data: rm, error: rmErr } = await supabaseAdmin.storage
            .from("lgpd-exports")
            .remove(paths);
          if (rmErr) return json(500, { ok: false, error: rmErr.message });
          removed = rm?.length ?? paths.length;
        }

        const ids = (expired ?? []).map((r) => r.id);
        if (ids.length) {
          await supabaseAdmin
            .from("lgpd_requests")
            .update({ status: "expired" })
            .in("id", ids);
        }

        return json(200, {
          ok: true,
          scanned: expired?.length ?? 0,
          removed,
          at: nowIso,
        });
      },
    },
  },
});
