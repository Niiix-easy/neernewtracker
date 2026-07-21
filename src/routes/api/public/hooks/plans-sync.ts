import { createFileRoute } from "@tanstack/react-router";

/**
 * Endpoint público chamado por pg_cron para reexecutar a sincronização
 * de planos com Stripe periodicamente. Autenticado por header
 * `x-monitor-secret` = MONITOR_SHARED_SECRET.
 */
export const Route = createFileRoute("/api/public/hooks/plans-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.MONITOR_SHARED_SECRET;
        const provided = request.headers.get("x-monitor-secret");
        if (!secret || provided !== secret) {
          return new Response(JSON.stringify({ error: "unauthorized" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          });
        }

        let body: { env?: string; source?: string } = {};
        try {
          body = await request.json();
        } catch {
          body = {};
        }
        const env = body.env === "live" ? "live" : "sandbox";

        try {
          const { runPlansSync } = await import("@/lib/plans-sync-core.server");
          const summary = await runPlansSync({
            env,
            actorUserId: null,
            source: "cron",
          });
          return Response.json({ ok: true, summary });
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          console.error(
            JSON.stringify({
              level: "error",
              channel: "plans-sync-cron",
              msg: "sync failed",
              error: message,
            }),
          );
          return new Response(
            JSON.stringify({ ok: false, error: message }),
            { status: 500, headers: { "content-type": "application/json" } },
          );
        }
      },
    },
  },
});
