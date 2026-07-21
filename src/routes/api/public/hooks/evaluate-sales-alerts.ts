/**
 * Cron endpoint: percorre todas as regras `enabled=true` e avalia queda de
 * vendas para cada usuário, persistindo em `marketplace_sales_alert_evaluations`
 * e disparando Slack via `alert_destinations` (integration_key='marketplace_sales').
 * Agendado por pg_cron via apikey pública.
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/evaluate-sales-alerts")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey");
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: rules } = await supabaseAdmin
          .from("marketplace_sales_alert_rules")
          .select("*")
          .eq("enabled", true);

        const money = (n: number) =>
          new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n);

        // Cache de destinos por user_id
        const destCache = new Map<string, string | null>();
        async function getSlack(userId: string) {
          if (destCache.has(userId)) return destCache.get(userId)!;
          const { data: dest } = await supabaseAdmin
            .from("alert_destinations")
            .select("slack_webhook_url, enabled")
            .eq("integration_key", "marketplace_sales")
            .maybeSingle();
          const url = dest?.enabled ? dest?.slack_webhook_url ?? null : null;
          destCache.set(userId, url);
          return url;
        }

        let evaluated = 0;
        let alerted = 0;
        let notified = 0;
        for (const r of rules ?? []) {
          evaluated++;
          const w = r.window_days as number;
          const now = Date.now();
          const startCurr = new Date(now - w * 86400_000).toISOString();
          const startPrev = new Date(now - 2 * w * 86400_000).toISOString();

          let base = supabaseAdmin
            .from("marketplace_orders")
            .select("gross_amount, ordered_at")
            .eq("user_id", r.user_id)
            .eq("platform", r.platform)
            .gte("ordered_at", startPrev);
          if (r.connection_id) base = base.eq("connection_id", r.connection_id);
          const { data: rows } = await base;

          let curr = 0;
          let prev = 0;
          for (const o of rows ?? []) {
            const t = new Date(o.ordered_at ?? 0).getTime();
            const amt = Number(o.gross_amount ?? 0);
            if (t >= new Date(startCurr).getTime()) curr += amt;
            else prev += amt;
          }
          const dropPct = prev > 0 ? ((prev - curr) / prev) * 100 : 0;
          const alert = dropPct >= Number(r.threshold_pct);

          const channels: string[] = [];
          let didNotify = false;
          if (alert) {
            alerted++;
            const cooldown = Number((r as any).min_notify_interval_minutes ?? 360);
            const last = r.last_notified_at ? new Date(r.last_notified_at).getTime() : 0;
            if (Date.now() - last >= cooldown * 60_000) {
              if ((r as any).notify_slack !== false) {
                const slack = await getSlack(r.user_id);
                if (slack) {
                  try {
                    const resp = await fetch(slack, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        text:
                          `🔻 *Queda em ${r.platform}* (${w}d)\n` +
                          `Queda ${dropPct.toFixed(1)}% • limite ${r.threshold_pct}%\n` +
                          `Atual ${money(curr)} vs ${money(prev)} anterior`,
                      }),
                    });
                    if (resp.ok) channels.push("slack");
                  } catch {
                    /* ignore */
                  }
                }
              }
              if ((r as any).notify_email !== false && (r as any).email_to) {
                channels.push("email_queued");
              }
              didNotify = channels.length > 0;
              if (didNotify) {
                notified++;
                await supabaseAdmin
                  .from("marketplace_sales_alert_rules")
                  .update({
                    last_notified_at: new Date().toISOString(),
                    last_drop_pct: dropPct,
                  })
                  .eq("id", r.id);
              }
            }
          }

          await supabaseAdmin.from("marketplace_sales_alert_evaluations").insert({
            user_id: r.user_id,
            rule_id: r.id,
            platform: r.platform,
            connection_id: r.connection_id ?? null,
            window_days: w,
            threshold_pct: Number(r.threshold_pct),
            current_gross: curr,
            previous_gross: prev,
            drop_pct: Number(dropPct.toFixed(2)),
            alert,
            notified: didNotify,
            notification_channels: channels,
            source: "cron",
          });
        }

        return new Response(
          JSON.stringify({ evaluated, alerted, notified, ts: new Date().toISOString() }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  },
});
