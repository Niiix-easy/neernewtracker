/**
 * Cron endpoint — recálculo diário dos agregados de campanha.
 *
 * Chama `public.rollup_campaign_metrics` com o service_role e registra a
 * execução em `public.campaign_rollup_runs` (origem `cron`) para que o Admin
 * consiga exibir o último horário/status de execução.
 *
 * Autenticado via header `apikey` = SUPABASE_PUBLISHABLE_KEY (pg_cron).
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/campaign-rollup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey");
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("unauthorized", { status: 401 });
        }

        let days = 7;
        try {
          const body = (await request.json()) as { days?: number } | null;
          if (body && typeof body.days === "number") {
            days = Math.max(1, Math.min(180, Math.trunc(body.days)));
          }
        } catch {
          /* corpo vazio => usa o padrão */
        }

        const startedAt = new Date().toISOString();
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const { data, error } = await supabaseAdmin.rpc("rollup_campaign_metrics", {
          _days: days,
        });

        const first = Array.isArray(data) ? (data[0] as Record<string, number> | undefined) : null;
        const rowsUpserted = Number(first?.rows_upserted ?? 0);

        await supabaseAdmin.from("campaign_rollup_runs").insert({
          source: "cron",
          window_days: days,
          rows_upserted: error ? 0 : rowsUpserted,
          status: error ? "error" : "success",
          error: error?.message ?? null,
          started_at: startedAt,
          finished_at: new Date().toISOString(),
        });

        if (error) {
          return Response.json({ ok: false, error: error.message }, { status: 500 });
        }
        return Response.json({ ok: true, rowsUpserted, days });
      },
    },
  },
});
