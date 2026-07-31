/**
 * Alerta operacional automático quando o endpoint de health de segurança
 * responde HTTP 503 (algum módulo fora do ar).
 *
 * Envia para Slack (`SECURITY_SLACK_WEBHOOK_URL`) e para o webhook configurado
 * em `security_scan_schedule`, registrando cada tentativa em
 * `security_notify_deliveries` com o mesmo correlation id do health check.
 * Aplica um throttle simples para não inundar o canal quando o monitor externo
 * consulta o endpoint a cada poucos minutos.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { healthSignature, shouldSilence, type HealthAck } from "@/lib/security-health-ack";

const THROTTLE_MINUTES = 15;

export type HealthAlertResult = {
  dispatched: boolean;
  throttled: boolean;
  /** true quando o silêncio veio de um ack manual (não do throttle). */
  acked?: boolean;
  channels: Array<{ channel: string; ok: boolean; error?: string | null }>;
};


function buildMessage(payload: any, correlationId: string) {
  const down = (payload?.modules ?? [])
    .filter((m: any) => m.status !== "ok")
    .map((m: any) => `• *${m.name}* — ${m.status}: ${m.detail ?? "sem detalhe"}`)
    .join("\n");
  const text =
    `🚨 *Security health DOWN* (HTTP 503)\n` +
    `Correlation: \`${correlationId}\`\n` +
    (down || "• módulos indisponíveis");
  return { text, payload };
}

async function post(url: string, body: unknown) {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { ok: res.ok, httpStatus: res.status, error: res.ok ? null : `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, httpStatus: null, error: e instanceof Error ? e.message : "erro de rede" };
  }
}

/** Dispara o alerta respeitando ack manual, throttle e registro de entregas. */
export async function dispatchHealthDownAlert(
  supabase: any,
  payload: any,
  correlationId: string,
): Promise<HealthAlertResult> {
  // 1) Ack manual por janela de tempo — silencia enquanto a condição não mudar.
  try {
    const { data: ackRow } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "security_health_ack")
      .maybeSingle();
    const decision = shouldSilence(
      (ackRow?.value ?? null) as HealthAck | null,
      healthSignature(payload?.modules ?? []),
    );
    if (decision.silenced) return { dispatched: false, throttled: true, acked: true, channels: [] };
  } catch {
    /* ack indisponível nunca bloqueia o alerta */
  }

  const since = new Date(Date.now() - THROTTLE_MINUTES * 60_000).toISOString();
  const { data: recent } = await supabase
    .from("security_notify_deliveries")
    .select("id")
    .eq("kind", "health_down")
    .gte("created_at", since)
    .limit(1);
  if ((recent ?? []).length > 0) return { dispatched: false, throttled: true, acked: false, channels: [] };


  const message = buildMessage(payload, correlationId);
  const channels: HealthAlertResult["channels"] = [];

  const slackUrl = process.env.SECURITY_SLACK_WEBHOOK_URL;
  if (slackUrl) {
    const r = await post(slackUrl, { text: message.text });
    channels.push({ channel: "slack", ok: r.ok, error: r.error });
    await supabase.from("security_notify_deliveries").insert({
      correlation_id: correlationId,
      kind: "health_down",
      channel: "slack",
      status: r.ok ? "sent" : "failed",
      attempt: 1,
      http_status: r.httpStatus,
      error: r.error,
      target: "slack",
      internal_ids: [],
      payload: message,
    });
  }

  const { data: cfg } = await supabase
    .from("security_scan_schedule")
    .select("webhook_url")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (cfg?.webhook_url) {
    const r = await post(cfg.webhook_url, { kind: "security_health_down", correlationId, payload });
    channels.push({ channel: "webhook", ok: r.ok, error: r.error });
    await supabase.from("security_notify_deliveries").insert({
      correlation_id: correlationId,
      kind: "health_down",
      channel: "webhook",
      status: r.ok ? "sent" : "failed",
      attempt: 1,
      http_status: r.httpStatus,
      error: r.error,
      target: cfg.webhook_url,
      internal_ids: [],
      payload: message,
    });
  }

  return { dispatched: channels.some((c) => c.ok), throttled: false, channels };
}
