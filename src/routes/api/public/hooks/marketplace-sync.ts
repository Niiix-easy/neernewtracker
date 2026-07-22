/**
 * Endpoint de cron: itera todas as conexões `connected` e roda sync
 * incremental. Suporta retentativas automáticas com backoff exponencial
 * (2m, 8m, 32m, 128m) via linhas `pending` na tabela `marketplace_sync_runs`
 * com `next_retry_at` e `parent_run_id`. Dispara alertas em `alert_destinations`
 * (integration_key='marketplace_sync') quando ocorre falha crítica (max
 * tentativas esgotadas) ou quando a taxa de falhas em 24h ultrapassa o
 * limite configurado.
 */
import { createFileRoute } from "@tanstack/react-router";
import { getAdapter, type MarketplacePlatform } from "@/lib/marketplaces";

const BACKOFF_MINUTES = [2, 8, 32, 128];
const FAILURE_RATE_THRESHOLD_PCT = 50; // em 24h, com ao menos 4 runs

function nextRetryAt(attempt: number): string | null {
  // attempt: número da tentativa que acabou de falhar (1-based)
  const idx = Math.min(attempt - 1, BACKOFF_MINUTES.length - 1);
  const mins = BACKOFF_MINUTES[idx];
  if (!mins) return null;
  return new Date(Date.now() + mins * 60_000).toISOString();
}

function baseAppUrl(request: Request): string {
  try {
    const u = new URL(request.url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
}

async function dispatchMarketplaceSyncAlert(
  supabaseAdmin: any,
  payload: {
    severity: "warn" | "error" | "critical";
    title: string;
    body: string;
    runId?: string | null;
    connectionId: string;
    platform: string;
    baseUrl: string;
  },
) {
  const { data: dest } = await supabaseAdmin
    .from("alert_destinations")
    .select("slack_webhook_url, email_to, enabled, min_severity, cooldown_minutes")
    .eq("integration_key", "marketplace_sync")
    .maybeSingle();
  if (!dest?.enabled) return;
  const order = { info: 0, warn: 1, error: 2, critical: 3 } as const;
  const min = (dest.min_severity ?? "warn") as keyof typeof order;
  if (order[payload.severity] < order[min]) return;

  const link = payload.runId ? `${payload.baseUrl}/admin/marketplace-sync-run/${payload.runId}` : `${payload.baseUrl}/admin/marketplace-status`;
  const text = `⚠️ *${payload.title}*\n${payload.body}\nRun: ${link}`;

  if (dest.slack_webhook_url) {
    try {
      await fetch(dest.slack_webhook_url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
    } catch {
      /* ignore */
    }
  }
  if (dest.email_to) {
    // Enfileira via tabela de notificações para o worker de e-mail existente.
    await supabaseAdmin.from("webhook_notifications_sent").insert({
      channel: "email",
      recipient: dest.email_to,
      subject: payload.title,
      body: text,
      severity: payload.severity,
      metadata: { runId: payload.runId, connectionId: payload.connectionId, platform: payload.platform, link },
    }).then(() => null).catch(() => null);
  }
}

function categorizeError(msg: string | null | undefined): string {
  const m = (msg ?? "").toLowerCase();
  if (!m) return "other";
  if (/(401|403|unauthor|forbidden|token|invalid[_ ]?grant|api[_ ]?key|credential)/.test(m)) return "auth";
  if (/(429|rate[_ ]?limit|too many requests|quota)/.test(m)) return "rate_limit";
  if (/(timeout|timed out|etimedout|deadline)/.test(m)) return "timeout";
  if (/(validation|schema|invalid[_ ]?payload|zod|bad request|400)/.test(m)) return "validation";
  if (/(network|econnrefused|enotfound|fetch failed|socket|dns|5\d\d)/.test(m)) return "network";
  return "other";
}

async function dispatchByAlertConfig(
  supabaseAdmin: any,
  args: {
    platform: string;
    category: string;
    severity: "warn" | "error" | "critical";
    title: string;
    body: string;
    runId: string | null;
    connectionId: string;
    baseUrl: string;
  },
) {
  const { data: configs } = await supabaseAdmin
    .from("marketplace_sync_alert_configs")
    .select("*")
    .eq("enabled", true)
    .eq("platform", args.platform)
    .in("category", [args.category, "any"]);
  if (!configs || configs.length === 0) return;
  const order = { info: 0, warn: 1, error: 2, critical: 3 } as const;
  const since24 = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data: last24 } = await supabaseAdmin
    .from("marketplace_sync_runs")
    .select("status, error_message")
    .eq("connection_id", args.connectionId)
    .gte("started_at", since24);
  const failsByCat = new Map<string, number>();
  for (const r of last24 ?? []) {
    if (r.status !== "failed") continue;
    const cat = categorizeError(r.error_message);
    failsByCat.set(cat, (failsByCat.get(cat) ?? 0) + 1);
  }
  const count = args.category === "any" ? Array.from(failsByCat.values()).reduce((a, b) => a + b, 0) : failsByCat.get(args.category) ?? 0;
  const link = args.runId ? `${args.baseUrl}/admin/marketplace-sync-run/${args.runId}` : `${args.baseUrl}/admin/marketplace-status`;
  for (const cfg of configs) {
    if (order[args.severity] < order[cfg.min_severity as keyof typeof order]) continue;
    if (count < (cfg.threshold_24h ?? 0)) continue;
    const text = `⚠️ *${args.title}* [${args.platform}/${args.category}]\n${args.body}\nOcorrências 24h: ${count} (threshold ${cfg.threshold_24h})\nRun: ${link}`;
    if (cfg.slack_webhook_url) {
      try {
        await fetch(cfg.slack_webhook_url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
      } catch { /* ignore */ }
    }
    if (cfg.email_to) {
      await supabaseAdmin.from("webhook_notifications_sent").insert({
        channel: "email",
        recipient: cfg.email_to,
        subject: args.title,
        body: text,
        severity: args.severity,
        metadata: { runId: args.runId, connectionId: args.connectionId, platform: args.platform, category: args.category, link },
      }).then(() => null).catch(() => null);
    }
  }
}


async function runOne(
  supabaseAdmin: any,
  run: {
    id: string;
    user_id: string;
    connection_id: string;
    platform: MarketplacePlatform;
    attempt: number;
    max_attempts: number;
    parent_run_id: string | null;
  },
  credentials: Record<string, string>,
  baseUrl: string,
) {
  const started = Date.now();
  await supabaseAdmin
    .from("marketplace_sync_runs")
    .update({ status: "running", started_at: new Date().toISOString() })
    .eq("id", run.id);
  try {
    const adapter = getAdapter(run.platform);
    const since = new Date(Date.now() - 3 * 24 * 3600 * 1000);
    const orders = await adapter.fetchOrders(credentials, since);
    let n = 0;
    let u = 0;
    for (const o of orders) {
      const { data } = await supabaseAdmin
        .from("marketplace_orders")
        .upsert(
          {
            user_id: run.user_id,
            connection_id: run.connection_id,
            platform: run.platform,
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
      .eq("id", run.id);
    await supabaseAdmin
      .from("marketplace_connections")
      .update({ last_sync_at: new Date().toISOString(), status: "connected", error_message: null })
      .eq("id", run.connection_id);
    return { id: run.connection_id, ok: true, attempt: run.attempt };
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
      .eq("id", run.id);

    // Agenda retry se ainda há tentativas
    if (run.attempt < run.max_attempts) {
      const retryAt = nextRetryAt(run.attempt);
      await supabaseAdmin.from("marketplace_sync_runs").insert({
        user_id: run.user_id,
        connection_id: run.connection_id,
        platform: run.platform,
        kind: "retry",
        status: "pending",
        attempt: run.attempt + 1,
        max_attempts: run.max_attempts,
        next_retry_at: retryAt,
        parent_run_id: run.parent_run_id ?? run.id,
        error_message: `Aguardando retry após: ${msg.slice(0, 200)}`,
      });
    } else {
      await supabaseAdmin
        .from("marketplace_connections")
        .update({ status: "error", error_message: msg })
        .eq("id", run.connection_id);
    }

    // Checa janela de manutenção para decidir se envia alertas
    const nowIso = new Date().toISOString();
    const { data: mwRows } = await supabaseAdmin
      .from("marketplace_maintenance_windows")
      .select("suppress_alerts")
      .eq("connection_id", run.connection_id)
      .lte("starts_at", nowIso)
      .gte("ends_at", nowIso);
    const suppressAlerts = ((mwRows ?? []) as Array<{ suppress_alerts: boolean }>).some((r) => r.suppress_alerts);

    if (!suppressAlerts && run.attempt >= run.max_attempts) {
      await dispatchMarketplaceSyncAlert(supabaseAdmin, {
        severity: "critical",
        title: `Auto-sync ${run.platform}: falha permanente`,
        body: `Tentativas esgotadas (${run.attempt}/${run.max_attempts}). Erro: ${msg.slice(0, 240)}`,
        runId: run.id,
        connectionId: run.connection_id,
        platform: run.platform,
        baseUrl,
      });
    }

    // Alerta por taxa de falha elevada em 24h (mín. 4 runs)
    if (!suppressAlerts) {
      const since24 = new Date(Date.now() - 24 * 3600_000).toISOString();
      const { data: last24 } = await supabaseAdmin
        .from("marketplace_sync_runs")
        .select("status")
        .eq("connection_id", run.connection_id)
        .gte("started_at", since24);
      const total = (last24 ?? []).length;
      const failed = (last24 ?? []).filter((r: any) => r.status === "failed").length;
      if (total >= 4) {
        const rate = Math.round((failed / total) * 100);
        if (rate >= FAILURE_RATE_THRESHOLD_PCT) {
          await dispatchMarketplaceSyncAlert(supabaseAdmin, {
            severity: "error",
            title: `Auto-sync ${run.platform}: taxa de falha ${rate}% (24h)`,
            body: `${failed}/${total} execuções falharam nas últimas 24h. Última mensagem: ${msg.slice(0, 200)}`,
            runId: run.id,
            connectionId: run.connection_id,
            platform: run.platform,
            baseUrl,
          });
        }
      }

      // Alertas por platform+category
      await dispatchByAlertConfig(supabaseAdmin, {
        platform: run.platform,
        category: categorizeError(msg),
        severity: run.attempt >= run.max_attempts ? "critical" : "error",
        title: `Auto-sync ${run.platform}: falha ${categorizeError(msg)}`,
        body: msg.slice(0, 240),
        runId: run.id,
        connectionId: run.connection_id,
        baseUrl,
      });
    }
    return { id: run.connection_id, ok: false, error: msg, attempt: run.attempt };
  }
}


async function isInMaintenance(
  supabaseAdmin: any,
  connectionId: string,
): Promise<{ suppressRetries: boolean; suppressAlerts: boolean; active: boolean }> {
  const nowIso = new Date().toISOString();
  const { data } = await supabaseAdmin
    .from("marketplace_maintenance_windows")
    .select("suppress_retries, suppress_alerts")
    .eq("connection_id", connectionId)
    .lte("starts_at", nowIso)
    .gte("ends_at", nowIso);
  const rows = (data ?? []) as Array<{ suppress_retries: boolean; suppress_alerts: boolean }>;
  if (rows.length === 0) return { suppressRetries: false, suppressAlerts: false, active: false };
  return {
    suppressRetries: rows.some((r) => r.suppress_retries),
    suppressAlerts: rows.some((r) => r.suppress_alerts),
    active: true,
  };
}

export const Route = createFileRoute("/api/public/hooks/marketplace-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey");
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const results: Array<{ id: string; ok: boolean; error?: string; attempt: number; skipped?: string }> = [];
        const baseUrl = baseAppUrl(request);


        // 1) Processa retries pendentes cujo next_retry_at já venceu
        const nowIso = new Date().toISOString();
        const { data: pending } = await supabaseAdmin
          .from("marketplace_sync_runs")
          .select("id, user_id, connection_id, platform, attempt, max_attempts, parent_run_id")
          .eq("status", "pending")
          .lte("next_retry_at", nowIso)
          .limit(50);

        for (const p of pending ?? []) {
          const { data: conn } = await supabaseAdmin
            .from("marketplace_connections")
            .select("credentials, status, auto_sync_paused")
            .eq("id", p.connection_id)
            .maybeSingle();
          if (!conn) continue;
          if (conn.auto_sync_paused) continue; // pausado: não processa retry
          const mw = await isInMaintenance(supabaseAdmin, p.connection_id);
          if (mw.suppressRetries) {
            results.push({ id: p.connection_id, ok: false, attempt: p.attempt, skipped: "maintenance_window" });
            continue;
          }
          results.push(await runOne(supabaseAdmin, p as any, conn.credentials as Record<string, string>, baseUrl));
        }

        // 2) Ciclo normal de sincronização (attempt=1) por conexão connected
        const { data: conns } = await supabaseAdmin
          .from("marketplace_connections")
          .select("id, user_id, platform, credentials, auto_sync_paused")
          .eq("status", "connected")
          .eq("auto_sync_paused", false);

        for (const c of conns ?? []) {
          const mw = await isInMaintenance(supabaseAdmin, c.id);
          if (mw.suppressRetries) {
            results.push({ id: c.id, ok: false, attempt: 0, skipped: "maintenance_window" });
            continue;
          }
          const runIns = await supabaseAdmin
            .from("marketplace_sync_runs")
            .insert({
              user_id: c.user_id,
              connection_id: c.id,
              platform: c.platform,
              kind: "cron",
              status: "running",
              attempt: 1,
              max_attempts: 4,
            })
            .select("id")
            .single();
          const runId = runIns.data?.id;
          if (!runId) continue;
          results.push(
            await runOne(
              supabaseAdmin,
              {
                id: runId,
                user_id: c.user_id,
                connection_id: c.id,
                platform: c.platform as MarketplacePlatform,
                attempt: 1,
                max_attempts: 4,
                parent_run_id: null,
              },
              c.credentials as Record<string, string>,
              baseUrl,
            ),
          );
        }

        return new Response(JSON.stringify({ processed: results.length, results }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  },
});
