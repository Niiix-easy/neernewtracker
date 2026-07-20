/**
 * Endpoint de cron (pg_cron / scheduler externo) que dispara o monitor de
 * taxa de duplicatas do webhook Stripe. Protegido por header
 * `x-monitor-secret` (env: MONITOR_SHARED_SECRET).
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/monitors/duplicate-rate")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.MONITOR_SHARED_SECRET;
        if (!secret || request.headers.get("x-monitor-secret") !== secret) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { checkDuplicateRate } = await import("@/lib/duplicate-rate-monitor.server");
        try {
          const result = await checkDuplicateRate();
          return Response.json(result);
        } catch (e) {
          console.error("[duplicate-rate monitor] error:", e);
          return new Response("monitor failed", { status: 500 });
        }
      },
    },
  },
});
