/**
 * Endpoint de cron (pg_cron / scheduler externo) que dispara o monitor de
 * taxa de duplicatas do webhook Stripe. Autenticado por header
 * `x-monitor-secret`, comparado contra o valor salvo em
 * `monitor_settings.monitor_shared_secret` **ou** a env `MONITOR_SHARED_SECRET`
 * (compat com scheduler antigo). Aceita query `?correlationIdPrefix=` para
 * filtrar uma onda específica.
 */
import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "crypto";

async function getSavedSecret(): Promise<string | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabaseAdmin as any)
      .from("monitor_settings")
      .select("monitor_shared_secret")
      .eq("id", 1)
      .maybeSingle();
    return data?.monitor_shared_secret ?? null;
  } catch {
    return null;
  }
}

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export const Route = createFileRoute("/api/public/monitors/duplicate-rate")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const provided = request.headers.get("x-monitor-secret") ?? "";
        const envSecret = process.env.MONITOR_SHARED_SECRET ?? "";
        const dbSecret = (await getSavedSecret()) ?? "";
        if (!provided || (!envSecret && !dbSecret)) {
          return new Response("Unauthorized", { status: 401 });
        }
        const ok = (envSecret && safeEq(provided, envSecret))
          || (dbSecret && safeEq(provided, dbSecret));
        if (!ok) return new Response("Unauthorized", { status: 401 });

        const url = new URL(request.url);
        const correlationIdPrefix = url.searchParams.get("correlationIdPrefix") || undefined;

        const { checkDuplicateRate } = await import("@/lib/duplicate-rate-monitor.server");
        try {
          const result = await checkDuplicateRate({ correlationIdPrefix });
          return Response.json(result);
        } catch (e) {
          console.error("[duplicate-rate monitor] error:", e);
          return new Response("monitor failed", { status: 500 });
        }
      },
    },
  },
});
