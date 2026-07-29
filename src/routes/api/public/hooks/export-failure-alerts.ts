/**
 * Cron endpoint: avalia falhas recorrentes de exportação (truncamento
 * excessivo, rate limiting elevado, falhas de streaming e canais de alerta
 * degradados) e dispara os alertas configurados. Opcionalmente reprocessa
 * automaticamente a fila de dead-letter de alertas.
 *
 * Autenticado via header `apikey` = SUPABASE_PUBLISHABLE_KEY (pg_cron).
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/export-failure-alerts")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey");
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { runExportFailureAlertScan } = await import("@/lib/export-failure-alerts.server");
        const { replayPendingDeadLetters } = await import(
          "@/lib/alert-dead-letter-replay.server"
        );

        const baseUrl = new URL(request.url).origin;
        const url = new URL(request.url);
        const replay = url.searchParams.get("replayDeadLetters") !== "0";

        try {
          const scan = await runExportFailureAlertScan(supabaseAdmin as never, baseUrl);
          const dead = replay
            ? await replayPendingDeadLetters(supabaseAdmin as never, { max: 20 })
            : { processed: 0, delivered: 0, failed: 0, results: [] };

          return Response.json({
            ok: true,
            evaluated: scan.evaluated,
            alerts: scan.alerts.map((a) => ({
              metric: a.metric,
              profile: a.profile,
              channel: a.channel,
              severity: a.severity,
              observed: a.observed,
              threshold: a.threshold,
              dispatched: a.dispatched,
              deadLettered: a.deadLettered,
            })),
            deadLetters: { processed: dead.processed, delivered: dead.delivered, failed: dead.failed },
          });
        } catch (e) {
          return Response.json(
            { ok: false, error: e instanceof Error ? e.message : String(e) },
            { status: 500 },
          );
        }
      },
    },
  },
});
