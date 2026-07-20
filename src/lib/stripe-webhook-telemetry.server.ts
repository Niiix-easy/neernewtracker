/**
 * Telemetria server-side para falhas no pipeline de webhook Stripe. Envia
 * alerta ao Slack (quando `STRIPE_ALERTS_SLACK_WEBHOOK_URL` estiver
 * configurado) e loga estruturadamente para Sentry/Logtail via reencaminhador
 * genérico existente. Inclui link para o run do workflow quando executando
 * em CI (`GITHUB_RUN_ID` presente).
 */

export type StripeWebhookFailure = {
  eventId: string;
  eventType: string;
  env: "sandbox" | "live";
  source: "real" | "mock";
  error: string;
};

function runContext(): { runUrl?: string; repo?: string } {
  const repo = process.env.GITHUB_REPOSITORY;
  const runId = process.env.GITHUB_RUN_ID;
  const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  if (repo && runId) return { runUrl: `${server}/${repo}/actions/runs/${runId}`, repo };
  return {};
}

async function notifySlack(failure: StripeWebhookFailure): Promise<void> {
  const url = process.env.STRIPE_ALERTS_SLACK_WEBHOOK_URL
    ?? process.env.SECURITY_SLACK_WEBHOOK_URL;
  if (!url) return;
  const { runUrl } = runContext();
  const supaProject = process.env.SUPABASE_URL?.match(/https:\/\/([^.]+)/)?.[1];
  const logsUrl = supaProject
    ? `https://supabase.com/dashboard/project/${supaProject}/logs/edge-logs`
    : undefined;

  const blocks: unknown[] = [
    {
      type: "header",
      text: { type: "plain_text", text: `💳 Stripe webhook falhou (${failure.env}/${failure.source})` },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Evento:* \`${failure.eventType}\`  •  \`${failure.eventId}\`\n*Erro:* \`${failure.error.slice(0, 400)}\``,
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
      body: JSON.stringify({ text: `Stripe webhook failed: ${failure.eventType}`, blocks }),
    });
  } catch (e) {
    console.error("[stripe-webhook-telemetry] slack error:", e);
  }
}

async function persistEvent(failure: StripeWebhookFailure): Promise<void> {
  // Registro estruturado — coletores externos (Logtail, Sentry) capturam
  // stdout do worker/edge. Mantemos estável para grep em runbooks.
  console.error(
    JSON.stringify({
      level: "error",
      channel: "stripe-webhook",
      failure,
      ...runContext(),
      at: new Date().toISOString(),
    }),
  );
}

export async function reportStripeWebhookFailure(failure: StripeWebhookFailure): Promise<void> {
  await persistEvent(failure);
  await notifySlack(failure);
}
