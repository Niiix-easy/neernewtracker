/**
 * Cron endpoint — reconciliação diária (executa após o rollup).
 *
 * Compara eventos normalizados x agregados e grava o resumo em
 * `campaign_reconciliation_runs` para o Admin exibir os dias/origens
 * divergentes. Autenticado por `apikey` (pg_cron).
 */
import { createFileRoute } from "@tanstack/react-router";
import { buildReconRunStats } from "@/lib/recon-schedule";
import type { ReconRow } from "@/lib/campaign-reconciliation";

export const Route = createFileRoute("/api/public/hooks/campaign-reconciliation")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey");
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("unauthorized", { status: 401 });
        }

        let days = 14;
        try {
          const body = (await request.json()) as { days?: number } | null;
          if (body && typeof body.days === "number") {
            days = Math.max(1, Math.min(180, Math.trunc(body.days)));
          }
        } catch {
          /* corpo vazio => padrão */
        }

        const startedAt = new Date().toISOString();
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const { data, error } = await supabaseAdmin.rpc("campaign_reconciliation", { _days: days });
        const stats = buildReconRunStats((data ?? []) as unknown as ReconRow[]);

        await supabaseAdmin.from("campaign_reconciliation_runs").insert({
          source: "cron",
          status: error ? "error" : "success",
          days,
          rows_total: stats.rows_total,
          ok_count: stats.ok_count,
          warn_count: stats.warn_count,
          critical_count: stats.critical_count,
          worst_drift_pct: stats.worst_drift_pct,
          summary: { divergent: stats.divergent },
          error: error?.message ?? null,
          started_at: startedAt,
          finished_at: new Date().toISOString(),
        });

        if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });
        return Response.json({ ok: true, days, ...stats, divergent: stats.divergent.length });
      },
    },
  },
});
