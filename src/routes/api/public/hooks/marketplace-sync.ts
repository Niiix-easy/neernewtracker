/**
 * Endpoint de cron: itera todas as conexões `connected` e roda sync
 * incremental (últimos 30 dias). Chamado por pg_cron a cada 15min via
 * pg_net + apikey do projeto.
 */
import { createFileRoute } from "@tanstack/react-router";
import { getAdapter, type MarketplacePlatform } from "@/lib/marketplaces";

export const Route = createFileRoute("/api/public/hooks/marketplace-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey");
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: conns } = await supabaseAdmin
          .from("marketplace_connections")
          .select("id, user_id, platform, credentials")
          .eq("status", "connected");

        const results: Array<{ id: string; ok: boolean; error?: string }> = [];
        for (const c of conns ?? []) {
          const runIns = await supabaseAdmin
            .from("marketplace_sync_runs")
            .insert({
              user_id: c.user_id,
              connection_id: c.id,
              platform: c.platform,
              kind: "cron",
              status: "running",
            })
            .select("id")
            .single();
          const runId = runIns.data?.id;
          if (!runId) {
            results.push({ id: c.id, ok: false, error: "failed to create run" });
            continue;
          }
          const started = Date.now();
          try {
            const adapter = getAdapter(c.platform as MarketplacePlatform);
            const since = new Date(Date.now() - 3 * 24 * 3600 * 1000);
            const orders = await adapter.fetchOrders(c.credentials as Record<string, string>, since);
            let n = 0;
            let u = 0;
            for (const o of orders) {
              const { data } = await supabaseAdmin
                .from("marketplace_orders")
                .upsert(
                  {
                    user_id: c.user_id,
                    connection_id: c.id,
                    platform: c.platform,
                    external_id: o.external_id,
                    status: o.status,
                    currency: o.currency ?? "BRL",
                    gross_amount: o.gross_amount,
                    fees_amount: o.fees_amount,
                    shipping_amount: o.shipping_amount,
                    items: o.items as never,
                    raw_payload: (o.raw ?? null) as never,
                    ordered_at: o.ordered_at ?? null,
                  },
                  { onConflict: "connection_id,external_id" },
                )
                .select("id, created_at, updated_at")
                .single();
              if (data && data.created_at === data.updated_at) n++;
              else u++;
            }
            await supabaseAdmin
              .from("marketplace_sync_runs")
              .update({
                status: "success",
                orders_new: n,
                orders_updated: u,
                finished_at: new Date().toISOString(),
                duration_ms: Date.now() - started,
              })
              .eq("id", runId);
            await supabaseAdmin
              .from("marketplace_connections")
              .update({ last_sync_at: new Date().toISOString() })
              .eq("id", c.id);
            results.push({ id: c.id, ok: true });
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            await supabaseAdmin
              .from("marketplace_sync_runs")
              .update({
                status: "failed",
                error_message: msg,
                finished_at: new Date().toISOString(),
                duration_ms: Date.now() - started,
              })
              .eq("id", runId);
            results.push({ id: c.id, ok: false, error: msg });
          }
        }

        return new Response(JSON.stringify({ processed: results.length, results }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  },
});
