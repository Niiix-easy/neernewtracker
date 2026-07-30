/**
 * Cron público → executa a rotina de retenção/cleanup.
 * Agendado por pg_cron (ex.: diariamente às 03:00 BRT).
 *
 * Autenticado via header `apikey` = SUPABASE_PUBLISHABLE_KEY, igual aos
 * demais crons. Sem o segredo compartilhado responde 401.
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/retention-cleanup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey");
        const expected = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
        if (!expected || !apikey || apikey !== expected) {
          return new Response(
            JSON.stringify({ ok: false, error: "unauthorized: header apikey ausente ou inválido" }),
            { status: 401, headers: { "Content-Type": "application/json" } },
          );
        }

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
