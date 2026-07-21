/**
 * Telemetria server-side para o pipeline de webhook Stripe. Envia alerta
 * ao Slack e loga estruturadamente para Sentry/Logtail. Cada mensagem
 * carrega um `correlationId` que também é propagado nos links de logs
 * do backend (Supabase) e do run do workflow (GitHub Actions).
 */

export type WebhookOutcome = "duplicate" | "processed" | "failed";

export type StripeWebhookTelemetry = {
  correlationId: string;
  eventId: string;
  eventType: string;
  env: "sandbox" | "live";
  source: "real" | "mock";
  outcome: WebhookOutcome;
  error?: string;
  /** Cabeçalhos relevantes já sanitizados (ex.: Stripe-Signature). */
  headers?: Record<string, string> | null;
  /** Campos explicativos (motivo, duplicateOfEventId, etc). */
  metadata?: Record<string, unknown> | null;
};

export function newCorrelationId(prefix = "swh"): string {
  const rand = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  return `${prefix}_${rand}`;
}

function runContext(correlationId: string): { runUrl?: string; logsUrl?: string; repo?: string } {
  const repo = process.env.GITHUB_REPOSITORY;
  const runId = process.env.GITHUB_RUN_ID;
  const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  const supaProject = process.env.SUPABASE_URL?.match(/https:\/\/([^.]+)/)?.[1];
  const out: { runUrl?: string; logsUrl?: string; repo?: string } = {};
  if (repo && runId) {
    // Anexa o correlationId como fragment — facilita achar a linha certa
    // no step summary depois de clicar no link.
    out.runUrl = `${server}/${repo}/actions/runs/${runId}#${correlationId}`;
    out.repo = repo;
  }
  if (supaProject) {
    const q = encodeURIComponent(correlationId);
    out.logsUrl = `https://supabase.com/dashboard/project/${supaProject}/logs/edge-logs?s=${q}`;
  }
  return out;
}

async function notifySlack(t: StripeWebhookTelemetry): Promise<void> {
  const url = process.env.STRIPE_ALERTS_SLACK_WEBHOOK_URL
    ?? process.env.SECURITY_SLACK_WEBHOOK_URL;
  if (!url) return;
  if (t.outcome === "processed") return; // só alerta em duplicate/failed
  const { runUrl, logsUrl } = runContext(t.correlationId);
  const emoji = t.outcome === "failed" ? "💳❌" : "♻️";
  const blocks: unknown[] = [
    { type: "header", text: { type: "plain_text", text: `${emoji} Stripe webhook (${t.env}/${t.source}) — ${t.outcome}` } },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: [
          `*Correlation:* \`${t.correlationId}\``,
          `*Evento:* \`${t.eventType}\`  •  \`${t.eventId}\``,
          t.error ? `*Erro:* \`${t.error.slice(0, 400)}\`` : null,
        ].filter(Boolean).join("\n"),
      },
    },
  ];
  const actions: Array<Record<string, unknown>> = [];
  if (runUrl) actions.push({ type: "button", text: { type: "plain_text", text: "Ver run" }, url: runUrl });
  if (logsUrl) actions.push({ type: "button", text: { type: "plain_text", text: "Logs backend" }, url: logsUrl });
  if (actions.length) blocks.push({ type: "actions", elements: actions });

  try {
    await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: `Stripe webhook ${t.outcome}: ${t.eventType} [${t.correlationId}]`, blocks }),
    });
  } catch (e) {
    console.error("[stripe-webhook-telemetry] slack error:", e);
  }
}

function persistEvent(t: StripeWebhookTelemetry): void {
  const level = t.outcome === "failed" ? "error" : "info";
  const ctx = runContext(t.correlationId);
  const log = JSON.stringify({
    level,
    channel: "stripe-webhook",
    correlationId: t.correlationId,
    telemetry: t,
    ...ctx,
    at: new Date().toISOString(),
  });
  if (level === "error") console.error(log); else console.log(log);
}

async function recordDelivery(t: StripeWebhookTelemetry): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabaseAdmin as any).from("stripe_webhook_deliveries").insert({
      correlation_id: t.correlationId,
      stripe_event_id: t.eventId,
      event_type: t.eventType,
      env: t.env,
      source: t.source,
      outcome: t.outcome,
      duplicate: t.outcome === "duplicate",
      error: t.error ?? null,
      headers: t.headers ?? null,
      metadata: t.metadata ?? null,
    });
  } catch (e) {
    console.error("[stripe-webhook-telemetry] persist error:", e);
  }
}

/** Extrai apenas headers seguros para armazenar (sem PII). */
export function sanitizeStripeHeaders(request: Request): Record<string, string> {
  const wanted = [
    "stripe-signature",
    "stripe-version",
    "user-agent",
    "content-type",
    "x-mock-token", // presente/ausente, valor mascarado abaixo
  ];
  const out: Record<string, string> = {};
  for (const k of wanted) {
    const v = request.headers.get(k);
    if (!v) continue;
    if (k === "x-mock-token") out[k] = "***"; // nunca ecoar token
    else out[k] = v;
  }
  return out;
}

export async function reportStripeWebhook(t: StripeWebhookTelemetry): Promise<void> {
  persistEvent(t);
  await recordDelivery(t);
  await notifySlack(t);
}

// Backwards-compat: mantém o nome antigo usado em código legado.
export async function reportStripeWebhookFailure(f: {
  eventId: string; eventType: string; env: "sandbox" | "live"; source: "real" | "mock"; error: string; correlationId?: string;
}): Promise<void> {
  await reportStripeWebhook({
    correlationId: f.correlationId ?? newCorrelationId(),
    eventId: f.eventId,
    eventType: f.eventType,
    env: f.env,
    source: f.source,
    outcome: "failed",
    error: f.error,
  });
}
