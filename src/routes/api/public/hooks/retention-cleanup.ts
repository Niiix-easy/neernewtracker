/**
 * Cron público → executa a rotina de retenção/cleanup.
 * Agendado por pg_cron (ex.: diariamente às 03:00 BRT).
 *
 * Autenticado via header `x-cron-secret` = CRON_SHARED_SECRET, igual aos
 * demais crons. Sem o segredo compartilhado responde 401.
 */
import { createFileRoute } from "@tanstack/react-router";
import { requireCronAuth } from "@/lib/cron-auth.server";

export const Route = createFileRoute("/api/public/hooks/retention-cleanup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const unauthorized = requireCronAuth(request);
        if (unauthorized) return unauthorized;

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { runRetentionCleanup } = await import("@/lib/retention.functions");
        try {
          const summary = await runRetentionCleanup(supabaseAdmin);

          return new Response(JSON.stringify({ ok: true, summary }), {
            headers: { "Content-Type": "application/json" },
          });
        } catch (e: any) {
          return new Response(JSON.stringify({ ok: false, error: String(e?.message ?? e) }), {
            status: 500, headers: { "Content-Type": "application/json" },
          });
        }
      },
    },
  },
});
