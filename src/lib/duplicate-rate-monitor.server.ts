/**
 * Monitor da taxa de duplicatas do webhook Stripe.
 * Consulta os últimos N registros em `subscription_events` (marcados com
 * `duplicate=true` pelo handler idempotente) e dispara alerta no Slack
 * se a taxa ultrapassar o limite configurável.
 *
 * Config via env:
 *   DUPLICATE_ALERT_WINDOW  (padrão: 200)   → últimos N eventos considerados
 *   DUPLICATE_ALERT_THRESHOLD (padrão: 0.25) → fração acima da qual alerta
 *   STRIPE_ALERTS_SLACK_WEBHOOK_URL / SECURITY_SLACK_WEBHOOK_URL → destino
 */

export type DuplicateRateResult = {
  window: number;
  duplicates: number;
  rate: number;
  threshold: number;
  triggered: boolean;
  sampleEventIds: string[];
  sampleCorrelationIds: string[];
};

type EventRow = {
  stripe_event_id: string | null;
  correlation_id: string | null;
  duplicate: boolean | null;
  created_at: string;
};

async function fetchRecentEvents(limit: number): Promise<EventRow[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabaseAdmin as any)
    .from("stripe_webhook_deliveries")
    .select("stripe_event_id, correlation_id, duplicate, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as EventRow[];
}

async function notifySlack(res: DuplicateRateResult): Promise<void> {
  const url = process.env.STRIPE_ALERTS_SLACK_WEBHOOK_URL
    ?? process.env.SECURITY_SLACK_WEBHOOK_URL;
  if (!url) return;
  const pct = (res.rate * 100).toFixed(1);
  const thr = (res.threshold * 100).toFixed(1);
  const body = {
    text: `♻️ Stripe webhook — taxa de duplicatas ${pct}% (limite ${thr}%)`,
    blocks: [
      { type: "header", text: { type: "plain_text", text: `♻️ Duplicatas Stripe acima do limite (${pct}%)` } },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: [
            `*Janela:* últimos *${res.window}* eventos`,
            `*Duplicatas:* ${res.duplicates}  •  *Taxa:* ${pct}% (limite ${thr}%)`,
            res.sampleEventIds.length ? `*Últimos event ids:*\n\`${res.sampleEventIds.join("`, `")}\`` : null,
            res.sampleCorrelationIds.length ? `*Correlation ids:*\n\`${res.sampleCorrelationIds.join("`, `")}\`` : null,
          ].filter(Boolean).join("\n"),
        },
      },
    ],
  };
  try {
    await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (e) {
    console.error("[duplicate-rate-monitor] slack error:", e);
  }
}

export async function checkDuplicateRate(): Promise<DuplicateRateResult> {
  const window = Number(process.env.DUPLICATE_ALERT_WINDOW ?? 200);
  const threshold = Number(process.env.DUPLICATE_ALERT_THRESHOLD ?? 0.25);
  const rows = await fetchRecentEvents(window);
  const dupes = rows.filter((r) => r.duplicate === true);
  const rate = rows.length ? dupes.length / rows.length : 0;
  const triggered = rows.length > 0 && rate > threshold;

  const result: DuplicateRateResult = {
    window: rows.length,
    duplicates: dupes.length,
    rate,
    threshold,
    triggered,
    sampleEventIds: dupes.slice(0, 5).map((r) => r.stripe_event_id ?? "?"),
    sampleCorrelationIds: dupes.slice(0, 5).map((r) => r.correlation_id ?? "?"),
  };

  console.log(JSON.stringify({
    channel: "stripe-duplicate-monitor",
    level: triggered ? "warn" : "info",
    ...result,
    at: new Date().toISOString(),
  }));

  if (triggered) await notifySlack(result);
  return result;
}
