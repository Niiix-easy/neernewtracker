/**
 * Cron público → executa a rotina de retenção/cleanup.
 * Agendado por pg_cron (ex.: diariamente às 03:00 BRT).
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/retention-cleanup")({
  server: {
    handlers: {
      POST: async () => {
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
