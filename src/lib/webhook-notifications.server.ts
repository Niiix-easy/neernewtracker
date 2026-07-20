/**
 * Dispatcher de notificações Slack + Email para alertas de webhook.
 *
 * Consulta `webhook_alert_rules` (regras por provider/IP com severidade),
 * conta ocorrências em `webhook_events` na janela, aplica cooldown baseado
 * em `webhook_notifications_sent`, dispara Slack via webhook e email via
 * Lovable Emails API. Todas as tentativas são auditadas.
 *
 * Chamado após ingestão de eventos e sob demanda pelo painel admin.
 */
import type { WebhookEventKind } from "@/lib/webhook-persistence.server";

type Severity = "info" | "warning" | "critical";
type Channel = "slack" | "email";
type SentStatus = "sent" | "failed" | "skipped_cooldown" | "skipped_disabled";

const SEVERITY_ORDER: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

type NotifyConfig = {
  enabled: boolean;
  slackUrl: string | null;
  emailRecipients: string[];
  minSeverity: Severity;
  cooldownMin: number;
};

async function loadConfig(): Promise<NotifyConfig> {
  try {
    const db = await admin();
    const { data } = await db
      .from("webhook_settings")
      .select("notifications_enabled, slack_webhook_url, email_recipients, min_severity, notification_cooldown_min")
      .eq("id", "00000000-0000-0000-0000-000000000001")
      .maybeSingle();
    return {
      enabled: !!data?.notifications_enabled,
      slackUrl: data?.slack_webhook_url ?? null,
      emailRecipients: (data?.email_recipients as string[] | null) ?? [],
      minSeverity: ((data?.min_severity as Severity | null) ?? "warning"),
      cooldownMin: data?.notification_cooldown_min ?? 10,
    };
  } catch {
    return { enabled: false, slackUrl: null, emailRecipients: [], minSeverity: "warning", cooldownMin: 10 };
  }
}

type Rule = {
  id: string;
  kind: WebhookEventKind;
  provider: string | null;
  ip: string | null;
  threshold: number;
  window_min: number;
  severity: Severity;
  enabled: boolean;
  notify_slack: boolean;
  notify_email: boolean;
};

async function loadRules(): Promise<Rule[]> {
  const db = await admin();
  const { data } = await db
    .from("webhook_alert_rules")
    .select("id, kind, provider, ip, threshold, window_min, severity, enabled, notify_slack, notify_email")
    .eq("enabled", true);
  return (data ?? []) as Rule[];
}

async function countEvents(kind: WebhookEventKind, provider: string | null, ip: string | null, windowMin: number): Promise<number> {
  const db = await admin();
  const since = new Date(Date.now() - windowMin * 60_000).toISOString();
  let q = db
    .from("webhook_events")
    .select("id", { count: "exact", head: true })
    .eq("kind", kind)
    .gte("occurred_at", since);
  if (provider) q = q.eq("provider", provider);
  if (ip) q = q.eq("ip", ip);
  const { count } = await q;
  return count ?? 0;
}

async function lastNotificationAt(
  kind: string, provider: string | null, ip: string | null, channel: Channel,
): Promise<number | null> {
  const db = await admin();
  let q = db
    .from("webhook_notifications_sent")
    .select("sent_at")
    .eq("kind", kind)
    .eq("channel", channel)
    .eq("status", "sent")
    .order("sent_at", { ascending: false })
    .limit(1);
  if (provider) q = q.eq("provider", provider);
  if (ip) q = q.eq("ip", ip);
  const { data } = await q;
  const last = data?.[0]?.sent_at;
  return last ? new Date(last).getTime() : null;
}

async function recordSent(input: {
  ruleId: string | null;
  kind: string;
  provider: string | null;
  ip: string | null;
  severity: Severity;
  channel: Channel;
  status: SentStatus;
  message: string;
  countInWindow: number;
}) {
  try {
    const db = await admin();
    await db.from("webhook_notifications_sent").insert({
      rule_id: input.ruleId,
      kind: input.kind,
      provider: input.provider,
      ip: input.ip,
      severity: input.severity,
      channel: input.channel,
      status: input.status,
      message: input.message.slice(0, 2000),
      count_in_window: input.countInWindow,
    });
  } catch (e) {
    console.warn("recordSent failed:", (e as Error).message);
  }
}

function severityEmoji(s: Severity) {
  return s === "critical" ? "🚨" : s === "warning" ? "⚠️" : "ℹ️";
}

function buildMessage(rule: Rule, count: number): string {
  const target = [
    rule.provider ? `provider=${rule.provider}` : "todos providers",
    rule.ip ? `ip=${rule.ip}` : null,
  ].filter(Boolean).join(" · ");
  return `${severityEmoji(rule.severity)} NerTracker · Webhooks · ${rule.kind.toUpperCase()}\n` +
    `Contagem: ${count} nas últimas ${rule.window_min} min (limiar ${rule.threshold})\n` +
    `Alvo: ${target}\nSeveridade: ${rule.severity.toUpperCase()}`;
}

async function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

/**
 * Envio Slack com retentativas exponenciais (300ms → 900ms → 2.7s).
 * Retentativa apenas em 5xx, 429 ou erro de rede.
 */
async function sendSlack(url: string, text: string): Promise<{ ok: boolean; error?: string; attempts: number }> {
  let lastError = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (res.ok) return { ok: true, attempts: attempt };
      lastError = `slack_http_${res.status}`;
      // Só faz sentido tentar de novo em 429/5xx
      if (res.status !== 429 && res.status < 500) return { ok: false, error: lastError, attempts: attempt };
    } catch (e) {
      lastError = (e as Error).message;
    }
    if (attempt < 3) await sleep(300 * Math.pow(3, attempt - 1));
  }
  return { ok: false, error: lastError, attempts: 3 };
}

async function sendEmailOnce(to: string, subject: string, text: string, apiKey: string): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const r = await fetch("https://email.lovable.app/api/v1/send", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        to, subject, text,
        html: `<pre style="font-family:ui-monospace,monospace;background:#f6f8fa;padding:12px;border-radius:6px">${text.replace(/</g, "&lt;")}</pre>`,
      }),
    });
    return { ok: r.ok, status: r.status };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

async function sendEmails(recipients: string[], subject: string, text: string): Promise<{ ok: boolean; error?: string; attempts: number }> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) return { ok: false, error: "no_lovable_api_key", attempts: 0 };
  let attempts = 0;
  const results: Array<{ ok: boolean; error?: string }> = [];
  for (const to of recipients) {
    let ok = false;
    let err = "";
    for (let attempt = 1; attempt <= 3; attempt++) {
      attempts++;
      const r = await sendEmailOnce(to, subject, text, apiKey);
      if (r.ok) { ok = true; break; }
      err = r.error ?? `http_${r.status}`;
      if (r.status && r.status !== 429 && r.status < 500) break;
      if (attempt < 3) await sleep(300 * Math.pow(3, attempt - 1));
    }
    results.push({ ok, error: ok ? undefined : err });
  }
  const failed = results.filter((r) => !r.ok);
  if (failed.length === recipients.length) return { ok: false, error: failed[0]?.error ?? "all_recipients_failed", attempts };
  if (failed.length > 0) return { ok: true, error: `partial_${failed.length}_of_${recipients.length}`, attempts };
  return { ok: true, attempts };
}

/** Registra ou atualiza contagem de falhas para o painel de auditoria. */
async function recordDeliveryFailure(input: {
  ruleId: string | null; kind: string; provider: string | null; ip: string | null;
  channel: Channel; error: string;
}): Promise<void> {
  try {
    const db = await admin();
    // Busca falha aberta (não-resolvida) para incrementar tentativas.
    const openQ = db.from("webhook_notification_delivery_failures")
      .select("id, attempts")
      .eq("kind", input.kind).eq("channel", input.channel)
      .is("resolved_at", null).order("last_failed_at", { ascending: false }).limit(1);
    const openWithProv = input.provider ? openQ.eq("provider", input.provider) : openQ.is("provider", null);
    const { data: open } = await (input.ip ? openWithProv.eq("ip", input.ip) : openWithProv.is("ip", null));
    if (open && open[0]) {
      await db.from("webhook_notification_delivery_failures").update({
        attempts: (open[0].attempts as number) + 1,
        last_error: input.error.slice(0, 500),
        last_failed_at: new Date().toISOString(),
      }).eq("id", open[0].id as string);
    } else {
      await db.from("webhook_notification_delivery_failures").insert({
        rule_id: input.ruleId, kind: input.kind, provider: input.provider, ip: input.ip,
        channel: input.channel, attempts: 1, last_error: input.error.slice(0, 500),
      });
    }
  } catch (e) {
    console.warn("recordDeliveryFailure failed:", (e as Error).message);
  }
}

async function markDeliveryResolved(input: {
  kind: string; provider: string | null; ip: string | null; channel: Channel;
}): Promise<void> {
  try {
    const db = await admin();
    let q = db.from("webhook_notification_delivery_failures")
      .update({ resolved_at: new Date().toISOString() })
      .eq("kind", input.kind).eq("channel", input.channel).is("resolved_at", null);
    q = input.provider ? q.eq("provider", input.provider) : q.is("provider", null);
    q = input.ip ? q.eq("ip", input.ip) : q.is("ip", null);
    await q;
  } catch { /* silencioso */ }
}



export type EvaluationResult = {
  triggered: number;
  sent: number;
  skipped: number;
  failed: number;
  details: Array<{
    ruleId: string;
    kind: string;
    provider: string | null;
    ip: string | null;
    severity: Severity;
    count: number;
    slack: SentStatus | null;
    email: SentStatus | null;
  }>;
};

/**
 * Avalia todas as regras habilitadas e dispara notificações
 * respeitando severidade mínima e cooldown. Idempotente:
 * se cooldown ativo, marca como skipped_cooldown sem enviar.
 */
export async function evaluateAndNotify(): Promise<EvaluationResult> {
  const result: EvaluationResult = { triggered: 0, sent: 0, skipped: 0, failed: 0, details: [] };
  const cfg = await loadConfig();
  const rules = await loadRules();
  const cooldownMs = cfg.cooldownMin * 60_000;
  const minLevel = SEVERITY_ORDER[cfg.minSeverity];

  for (const rule of rules) {
    if (SEVERITY_ORDER[rule.severity] < minLevel) continue;
    const count = await countEvents(rule.kind, rule.provider, rule.ip, rule.window_min);
    if (count < rule.threshold) continue;

    result.triggered++;
    const text = buildMessage(rule, count);
    const subject = `[NerTracker] ${rule.severity.toUpperCase()} · Webhook ${rule.kind}`;
    const detail: EvaluationResult["details"][number] = {
      ruleId: rule.id, kind: rule.kind, provider: rule.provider, ip: rule.ip,
      severity: rule.severity, count, slack: null, email: null,
    };

    // Slack
    if (rule.notify_slack) {
      if (!cfg.enabled || !cfg.slackUrl) {
        detail.slack = "skipped_disabled";
        await recordSent({ ruleId: rule.id, kind: rule.kind, provider: rule.provider, ip: rule.ip, severity: rule.severity, channel: "slack", status: "skipped_disabled", message: text, countInWindow: count });
        result.skipped++;
      } else {
        const last = await lastNotificationAt(rule.kind, rule.provider, rule.ip, "slack");
        if (last && Date.now() - last < cooldownMs) {
          detail.slack = "skipped_cooldown";
          await recordSent({ ruleId: rule.id, kind: rule.kind, provider: rule.provider, ip: rule.ip, severity: rule.severity, channel: "slack", status: "skipped_cooldown", message: text, countInWindow: count });
          result.skipped++;
        } else {
          const r = await sendSlack(cfg.slackUrl, text);
          detail.slack = r.ok ? "sent" : "failed";
          const msg = r.ok
            ? `${text}\nattempts=${r.attempts}`
            : `${text}\nerror=${r.error}\nattempts=${r.attempts}`;
          await recordSent({ ruleId: rule.id, kind: rule.kind, provider: rule.provider, ip: rule.ip, severity: rule.severity, channel: "slack", status: r.ok ? "sent" : "failed", message: msg, countInWindow: count });
          if (r.ok) { result.sent++; await markDeliveryResolved({ kind: rule.kind, provider: rule.provider, ip: rule.ip, channel: "slack" }); }
          else { result.failed++; await recordDeliveryFailure({ ruleId: rule.id, kind: rule.kind, provider: rule.provider, ip: rule.ip, channel: "slack", error: r.error ?? "unknown" }); }
        }
      }
    }

    // Email
    if (rule.notify_email) {
      if (!cfg.enabled || cfg.emailRecipients.length === 0) {
        detail.email = "skipped_disabled";
        await recordSent({ ruleId: rule.id, kind: rule.kind, provider: rule.provider, ip: rule.ip, severity: rule.severity, channel: "email", status: "skipped_disabled", message: text, countInWindow: count });
        result.skipped++;
      } else {
        const last = await lastNotificationAt(rule.kind, rule.provider, rule.ip, "email");
        if (last && Date.now() - last < cooldownMs) {
          detail.email = "skipped_cooldown";
          await recordSent({ ruleId: rule.id, kind: rule.kind, provider: rule.provider, ip: rule.ip, severity: rule.severity, channel: "email", status: "skipped_cooldown", message: text, countInWindow: count });
          result.skipped++;
        } else {
          const r = await sendEmails(cfg.emailRecipients, subject, text);
          detail.email = r.ok ? "sent" : "failed";
          const msg = r.ok
            ? `${text}\nattempts=${r.attempts}`
            : `${text}\nerror=${r.error}\nattempts=${r.attempts}`;
          await recordSent({ ruleId: rule.id, kind: rule.kind, provider: rule.provider, ip: rule.ip, severity: rule.severity, channel: "email", status: r.ok ? "sent" : "failed", message: msg, countInWindow: count });
          if (r.ok) { result.sent++; await markDeliveryResolved({ kind: rule.kind, provider: rule.provider, ip: rule.ip, channel: "email" }); }
          else { result.failed++; await recordDeliveryFailure({ ruleId: rule.id, kind: rule.kind, provider: rule.provider, ip: rule.ip, channel: "email", error: r.error ?? "unknown" }); }
        }
      }
    }

    result.details.push(detail);
  }
  return result;
}

/**
 * Envia mensagem de teste para os canais configurados,
 * ignorando cooldown e severidade mínima. Não grava em audit
 * como sent para não interferir no cooldown de alertas reais.
 */
export async function sendTestNotification(): Promise<{ slack: { ok: boolean; error?: string } | null; email: { ok: boolean; error?: string } | null }> {
  const cfg = await loadConfig();
  const text = `${severityEmoji("info")} NerTracker · Teste de notificação (${new Date().toISOString()})`;
  const subject = "[NerTracker] Teste de notificação";
  const out: { slack: { ok: boolean; error?: string } | null; email: { ok: boolean; error?: string } | null } = { slack: null, email: null };
  if (cfg.slackUrl) out.slack = await sendSlack(cfg.slackUrl, text);
  if (cfg.emailRecipients.length > 0) out.email = await sendEmails(cfg.emailRecipients, subject, text);
  return out;
}

/**
 * Valida e envia payload de amostra para uma URL Slack arbitrária
 * (ainda não salva). Útil para validar o webhook antes de salvar.
 */
export async function sendSlackTestToUrl(url: string): Promise<{ ok: boolean; error?: string; status?: number }> {
  // Validação de formato — apenas hooks.slack.com/services/*
  try {
    const u = new URL(url);
    if (u.hostname !== "hooks.slack.com" || !u.pathname.startsWith("/services/")) {
      return { ok: false, error: "invalid_slack_url" };
    }
  } catch {
    return { ok: false, error: "invalid_url" };
  }
  const text = `${severityEmoji("info")} NerTracker · Validação de webhook Slack\n` +
    `Payload de amostra enviado em ${new Date().toISOString()}\n` +
    `Se esta mensagem chegou no canal, a URL está funcional.`;
  const r = await sendSlack(url, text);
  return r;
}


/**
 * Retorna o cooldown ativo por (kind, provider, ip, channel) das regras
 * habilitadas: quando expira e quantos ms restam. Usado pelo painel admin
 * para mostrar o tempo restante sem recarregar (a UI calcula localmente).
 */
export type ActiveCooldown = {
  ruleId: string;
  kind: string;
  provider: string | null;
  ip: string | null;
  channel: Channel;
  lastSentAt: string;
  expiresAt: string;
  cooldownMin: number;
};

export async function getActiveCooldowns(): Promise<ActiveCooldown[]> {
  const cfg = await loadConfig();
  const rules = await loadRules();
  const out: ActiveCooldown[] = [];
  const now = Date.now();
  const cooldownMs = cfg.cooldownMin * 60_000;
  for (const rule of rules) {
    for (const ch of ["slack", "email"] as Channel[]) {
      if (ch === "slack" && !rule.notify_slack) continue;
      if (ch === "email" && !rule.notify_email) continue;
      const last = await lastNotificationAt(rule.kind, rule.provider, rule.ip, ch);
      if (!last) continue;
      const remaining = last + cooldownMs - now;
      if (remaining <= 0) continue;
      out.push({
        ruleId: rule.id, kind: rule.kind, provider: rule.provider, ip: rule.ip,
        channel: ch, lastSentAt: new Date(last).toISOString(),
        expiresAt: new Date(last + cooldownMs).toISOString(),
        cooldownMin: cfg.cooldownMin,
      });
    }
  }
  return out;
}

export type DeliveryFailureRow = {
  id: string;
  rule_id: string | null;
  kind: string;
  provider: string | null;
  ip: string | null;
  channel: string;
  attempts: number;
  last_error: string | null;
  first_failed_at: string;
  last_failed_at: string;
  resolved_at: string | null;
};

/** Lista falhas de entrega (opcionalmente apenas não resolvidas). */
export async function listDeliveryFailures(opts: { onlyOpen?: boolean; limit?: number } = {}): Promise<DeliveryFailureRow[]> {
  const db = await admin();
  let q = db.from("webhook_notification_delivery_failures")
    .select("id, rule_id, kind, provider, ip, channel, attempts, last_error, first_failed_at, last_failed_at, resolved_at")
    .order("last_failed_at", { ascending: false })
    .limit(Math.min(500, opts.limit ?? 100));
  if (opts.onlyOpen) q = q.is("resolved_at", null);
  const { data } = await q;
  return (data ?? []) as DeliveryFailureRow[];
}

/**
 * Falhas recorrentes: falhas abertas cujo `attempts >= threshold`.
 * Threshold vem de `webhook_settings.recurring_failure_threshold` (default 3),
 * ou pode ser passado explicitamente para preview no admin.
 */
export async function listRecurringFailures(
  opts: { threshold?: number; limit?: number } = {},
): Promise<{ threshold: number; items: DeliveryFailureRow[] }> {
  const db = await admin();
  let threshold = opts.threshold ?? null;
  if (threshold == null) {
    const { data } = await db.from("webhook_settings")
      .select("recurring_failure_threshold")
      .eq("id", "00000000-0000-0000-0000-000000000001").maybeSingle();
    threshold = (data as { recurring_failure_threshold?: number } | null)?.recurring_failure_threshold ?? 3;
  }
  const t = Math.max(1, Math.min(1000, threshold));
  const { data } = await db.from("webhook_notification_delivery_failures")
    .select("id, rule_id, kind, provider, ip, channel, attempts, last_error, first_failed_at, last_failed_at, resolved_at")
    .is("resolved_at", null)
    .gte("attempts", t)
    .order("attempts", { ascending: false })
    .order("last_failed_at", { ascending: false })
    .limit(Math.min(200, opts.limit ?? 50));
  return { threshold: t, items: (data ?? []) as DeliveryFailureRow[] };
}


export type DeliveryTimelineEntry = {
  attempt: number;
  sent_at: string;
  status: string;
  message: string | null;
  attempts_in_msg: number | null;
  delta_ms_from_first: number;
};

/**
 * Timeline de tentativas de envio (Slack/Email) associadas a uma falha:
 * lê `webhook_notifications_sent` no escopo (kind, provider, ip, channel)
 * entre first_failed_at e (resolved_at ?? agora + 1h) em ordem cronológica.
 * Também retorna o backoff estimado (delta em ms entre tentativas).
 */
export async function getDeliveryTimeline(failureId: string): Promise<{
  failure: DeliveryFailureRow | null;
  entries: DeliveryTimelineEntry[];
}> {
  const db = await admin();
  const { data: f } = await db.from("webhook_notification_delivery_failures")
    .select("id, rule_id, kind, provider, ip, channel, attempts, last_error, first_failed_at, last_failed_at, resolved_at")
    .eq("id", failureId).maybeSingle();
  if (!f) return { failure: null, entries: [] };
  const failure = f as DeliveryFailureRow;
  const from = failure.first_failed_at;
  const to = failure.resolved_at ?? new Date(Date.now() + 60 * 60_000).toISOString();

  let q = db.from("webhook_notifications_sent")
    .select("sent_at, status, message, count_in_window")
    .eq("kind", failure.kind).eq("channel", failure.channel)
    .gte("sent_at", from).lte("sent_at", to)
    .order("sent_at", { ascending: true }).limit(200);
  q = failure.provider ? q.eq("provider", failure.provider) : q.is("provider", null);
  q = failure.ip ? q.eq("ip", failure.ip) : q.is("ip", null);
  const { data } = await q;
  const rows = (data ?? []) as Array<{ sent_at: string; status: string; message: string | null }>;
  const first = rows[0] ? new Date(rows[0].sent_at).getTime() : 0;
  const entries: DeliveryTimelineEntry[] = rows.map((r, i) => {
    const m = r.message?.match(/attempts=(\d+)/);
    return {
      attempt: i + 1,
      sent_at: r.sent_at,
      status: r.status,
      message: r.message,
      attempts_in_msg: m ? Number(m[1]) : null,
      delta_ms_from_first: first ? new Date(r.sent_at).getTime() - first : 0,
    };
  });
  return { failure, entries };
}

/**
 * Reenviar notificação para uma falha recorrente (por failureId).
 * Ignora cooldown (é ação manual do admin) e usa a config atual
 * (slack_url / email_recipients). Registra `webhook_notifications_sent`
 * e resolve/atualiza a falha conforme o resultado.
 */
export async function resendRecurringFailure(failureId: string): Promise<{
  ok: boolean;
  slack: { ok: boolean; error?: string; attempts?: number } | null;
  email: { ok: boolean; error?: string; attempts?: number } | null;
  failure: DeliveryFailureRow | null;
}> {
  const db = await admin();
  const { data: f } = await db
    .from("webhook_notification_delivery_failures")
    .select("id, rule_id, kind, provider, ip, channel, attempts, last_error, first_failed_at, last_failed_at, resolved_at")
    .eq("id", failureId)
    .maybeSingle();
  if (!f) return { ok: false, slack: null, email: null, failure: null };
  const failure = f as DeliveryFailureRow;
  const cfg = await loadConfig();
  const severity: Severity = "warning";
  const text =
    `${severityEmoji(severity)} NerTracker · Reenvio manual · ${failure.kind.toUpperCase()}\n` +
    `Falha #${failure.id.slice(0, 8)} · ${failure.attempts} tentativas anteriores\n` +
    `Alvo: ${[failure.provider ? `provider=${failure.provider}` : "todos providers", failure.ip ? `ip=${failure.ip}` : null].filter(Boolean).join(" · ")}\n` +
    `Último erro: ${failure.last_error ?? "—"}`;
  const subject = `[NerTracker] REENVIO · Webhook ${failure.kind}`;

  const base = {
    ruleId: failure.rule_id, kind: failure.kind, provider: failure.provider, ip: failure.ip,
    severity, countInWindow: failure.attempts,
  };

  let slack: { ok: boolean; error?: string; attempts?: number } | null = null;
  let email: { ok: boolean; error?: string; attempts?: number } | null = null;

  if (failure.channel === "slack") {
    if (!cfg.slackUrl) {
      slack = { ok: false, error: "no_slack_url" };
      await recordSent({ ...base, channel: "slack", status: "skipped_disabled", message: text });
    } else {
      const r = await sendSlack(cfg.slackUrl, text);
      slack = r;
      const msg = r.ok ? `${text}\nattempts=${r.attempts} (manual_resend)` : `${text}\nerror=${r.error}\nattempts=${r.attempts} (manual_resend)`;
      await recordSent({ ...base, channel: "slack", status: r.ok ? "sent" : "failed", message: msg });
      if (r.ok) await markDeliveryResolved({ kind: failure.kind, provider: failure.provider, ip: failure.ip, channel: "slack" });
      else await recordDeliveryFailure({ ruleId: failure.rule_id, kind: failure.kind, provider: failure.provider, ip: failure.ip, channel: "slack", error: r.error ?? "unknown" });
    }
  }

  if (failure.channel === "email") {
    if (cfg.emailRecipients.length === 0) {
      email = { ok: false, error: "no_email_recipients" };
      await recordSent({ ...base, channel: "email", status: "skipped_disabled", message: text });
    } else {
      const r = await sendEmails(cfg.emailRecipients, subject, text);
      email = r;
      const msg = r.ok ? `${text}\nattempts=${r.attempts} (manual_resend)` : `${text}\nerror=${r.error}\nattempts=${r.attempts} (manual_resend)`;
      await recordSent({ ...base, channel: "email", status: r.ok ? "sent" : "failed", message: msg });
      if (r.ok) await markDeliveryResolved({ kind: failure.kind, provider: failure.provider, ip: failure.ip, channel: "email" });
      else await recordDeliveryFailure({ ruleId: failure.rule_id, kind: failure.kind, provider: failure.provider, ip: failure.ip, channel: "email", error: r.error ?? "unknown" });
    }
  }

  const ok = !!(slack?.ok || email?.ok);
  return { ok, slack, email, failure };
}
