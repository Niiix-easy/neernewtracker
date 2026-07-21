// Cron hook para executar a sincronização Focus NFe no horário agendado.
// Configurado via pg_cron (a cada hora). O handler:
//   1. Verifica apikey (anon key) — /api/public/* já bypass no edge, mas
//      exigimos o header para evitar chamadas externas espúrias.
//   2. Delega para `runScheduledFiscalSync`, que respeita
//      fiscal_config.schedule_enabled + next_run_at.
import { createFileRoute } from "@tanstack/react-router";
import { runScheduledFiscalSync } from "@/lib/fiscal.functions";

export const Route = createFileRoute("/api/public/hooks/fiscal-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey") ?? request.headers.get("x-api-key");
        const expected = process.env.SUPABASE_PUBLISHABLE_KEY;
        if (!apikey || !expected || apikey !== expected) {
          return new Response(JSON.stringify({ error: "unauthorized" }),
            { status: 401, headers: { "content-type": "application/json" } });
        }
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const result = await runScheduledFiscalSync(supabaseAdmin);
          return Response.json({ ok: true, result });
        } catch (e: any) {
          console.error("[fiscal-sync hook] error:", e);
          return new Response(JSON.stringify({ error: String(e?.message ?? e) }),
            { status: 500, headers: { "content-type": "application/json" } });
        }
      },
    },
  },
});
