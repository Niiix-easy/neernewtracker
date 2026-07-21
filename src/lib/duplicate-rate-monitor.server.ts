/**
 * Monitor da taxa de duplicatas do webhook Stripe.
 * Consulta os últimos N registros em `stripe_webhook_deliveries` e dispara
 * alerta no Slack se a taxa de `duplicate=true` ultrapassar o limite.
 *
 * Ordem de precedência da config:
 *   1. Overrides passados no `checkDuplicateRate({...})`
 *   2. Linha `monitor_settings` (id=1) do banco
 *   3. Env vars DUPLICATE_ALERT_WINDOW / DUPLICATE_ALERT_THRESHOLD
 *   4. Defaults (200 / 0.25)
 *
 * Filtro opcional por `correlation_id` (prefixo) permite inspecionar uma
 * "onda" específica de eventos sem alterar o valor persistido.
 */

export type DuplicateRateResult = {
  window: number;
  duplicates: number;
  rate: number;
  threshold: number;
  triggered: boolean;
  sampleEventIds: string[];
  sampleCorrelationIds: string[];
  correlationFilter?: string;
};

export type EventRow = {
  stripe_event_id: string | null;
  correlation_id: string | null;
  duplicate: boolean | null;
  created_at: string;
};

export type CheckOptions = {
  window?: number;
  threshold?: number;
  correlationIdPrefix?: string;
  /** Injetado nos testes para evitar Supabase e Slack. */
  fetchRows?: (limit: number, correlationIdPrefix?: string) => Promise<EventRow[]>;
  notify?: (r: DuplicateRateResult) => Promise<void>;
  /** Skipa lookup do banco (usado nos testes e no worker sem DB). */
  skipDbConfig?: boolean;
};

async function loadDbConfig(): Promise<{ window?: number; threshold?: number }> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabaseAdmin as any)
      .from("monitor_settings")
      .select("duplicate_window, duplicate_threshold")
      .eq("id", 1)
      .maybeSingle();
    if (!data) return {};
    return {
      window: Number(data.duplicate_window),
      threshold: Number(data.duplicate_threshold),
    };
  } catch (e) {
    console.error("[duplicate-rate-monitor] db config error:", e);
    return {};
  }
}

async function defaultFetchRows(limit: number, prefix?: string): Promise<EventRow[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q = (supabaseAdmin as any)
    .from("stripe_webhook_deliveries")
    .select("stripe_event_id, correlation_id, duplicate, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (prefix) q = q.like("correlation_id", `${prefix}%`);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as EventRow[];
}

/**
 * Constrói o payload Slack a partir do resultado do check. Extraído para
 * poder ser testado sem `fetch()` — garante que a mensagem contém a
 * % de duplicatas, o limite, e o link filtrado para /admin/duplicate-monitor.
 */
export function buildSlackAlert(res: DuplicateRateResult, appUrl: string, now = Date.now()) {
  const pct = (res.rate * 100).toFixed(1);
  const thr = (res.threshold * 100).toFixed(1);
  const from = new Date(now - 60 * 60_000).toISOString();
  const to = new Date(now + 5 * 60_000).toISOString();
  const monitorLink = `${appUrl}/admin/duplicate-monitor?runFrom=${encodeURIComponent(from)}&runTo=${encodeURIComponent(to)}&status=triggered`;
  const deliveriesLink = `${appUrl}/admin/stripe-deliveries?duplicateOnly=1&from=${encodeURIComponent(from)}`;

  return {
    monitorLink,
    deliveriesLink,
    pct,
    thr,
    body: {
      text: `♻️ Stripe webhook — taxa de duplicatas ${pct}% (limite ${thr}%)`,
      blocks: [
        { type: "header", text: { type: "plain_text", text: `♻️ Duplicatas Stripe ${pct}% > limite ${thr}%` } },
        {
          type: "section",
          fields: [
            { type: "mrkdwn", text: `*Janela avaliada:*\n${res.window} eventos` },
            { type: "mrkdwn", text: `*Duplicatas:*\n${res.duplicates} (${pct}%)` },
            { type: "mrkdwn", text: `*Limite configurado:*\n${thr}%` },
            { type: "mrkdwn", text: `*Filtro:*\n${res.correlationFilter ? `\`${res.correlationFilter}%\`` : "—"}` },
          ],
        },
        ...(res.sampleEventIds.length
          ? [{
              type: "section",
              text: {
                type: "mrkdwn",
                text: [
                  `*Últimos event ids:*\n\`${res.sampleEventIds.join("`, `")}\``,
                  res.sampleCorrelationIds.length ? `*Correlation ids:*\n\`${res.sampleCorrelationIds.join("`, `")}\`` : null,
                ].filter(Boolean).join("\n"),
              },
            }]
          : []),
        {
          type: "actions",
          elements: [
            { type: "button", text: { type: "plain_text", text: "Abrir monitor (filtrado)" }, url: monitorLink, style: "primary" },
            { type: "button", text: { type: "plain_text", text: "Ver entregas duplicadas" }, url: deliveriesLink },
          ],
        },
      ],
    },
  };
}

async function defaultNotify(res: DuplicateRateResult): Promise<void> {
  const url = process.env.STRIPE_ALERTS_SLACK_WEBHOOK_URL
    ?? process.env.SECURITY_SLACK_WEBHOOK_URL;
  if (!url) return;
  const appUrl = process.env.PUBLIC_APP_URL ?? "https://nertracker.lovable.app";
  const { body } = buildSlackAlert(res, appUrl);
  try {
    await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) {
    console.error("[duplicate-rate-monitor] slack error:", e);
  }
}


export async function checkDuplicateRate(opts: CheckOptions = {}): Promise<DuplicateRateResult> {
  const dbCfg = opts.skipDbConfig ? {} : await loadDbConfig();
  const window = Number(
    opts.window
      ?? dbCfg.window
      ?? process.env.DUPLICATE_ALERT_WINDOW
      ?? 200,
  );
  const threshold = Number(
    opts.threshold
      ?? dbCfg.threshold
      ?? process.env.DUPLICATE_ALERT_THRESHOLD
      ?? 0.25,
  );
  const fetchRows = opts.fetchRows ?? defaultFetchRows;
  const notify = opts.notify ?? defaultNotify;

  const rows = await fetchRows(window, opts.correlationIdPrefix);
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
    correlationFilter: opts.correlationIdPrefix,
  };

  console.log(JSON.stringify({
    channel: "stripe-duplicate-monitor",
    level: triggered ? "warn" : "info",
    ...result,
    at: new Date().toISOString(),
  }));

  if (triggered) await notify(result);
  return result;
}
