/**
 * MÓDULO INDEPENDENTE (server-only) — Envio dos alertas do retention-cleanup
 * para Slack e/ou e-mail interno, com severidade, limiar e agrupamento por
 * janela para reduzir ruído.
 *
 * Toda decisão é da política pura (`retention-alert-policy`); aqui só há I/O:
 * leitura das configurações, contagem de falhas da janela, envio e registro
 * em `retention_alert_dispatches`. Nunca lança — o cron não pode cair por
 * causa de um alerta.
 */
import {
  buildRetentionAlertMessage,
  decideRetentionDispatch,
  groupKeyForRun,
  normalizeAlertSettings,
  type RetentionAlertSettings,
} from "@/lib/retention-alert-policy";
import type { RetentionRunRow } from "@/lib/retention-metrics";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type DispatchResult = {
  sent: boolean;
  reason: string | null;
  severity: string;
  occurrences: number;
  channels: Array<{ channel: string; ok: boolean; error: string | null }>;
};

async function loadSettings(supabase: any): Promise<RetentionAlertSettings> {
  try {
    const { data } = await supabase
      .from("retention_alert_settings")
      .select("*")
      .eq("id", "default")
      .maybeSingle();
    return normalizeAlertSettings(data ?? null);
  } catch {
    return normalizeAlertSettings(null);
  }
}

/** Falhas do mesmo grupo dentro da janela (inclui a execução atual). */
async function countOccurrences(
  supabase: any,
  row: RetentionRunRow,
  settings: RetentionAlertSettings,
): Promise<number> {
  try {
    const since = new Date(Date.now() - settings.group_window_minutes * 60_000).toISOString();
    const { count } = await supabase
      .from("retention_cleanup_runs")
      .select("id", { count: "exact", head: true })
      .in("status", ["error", "partial"])
      .gte("started_at", since);
    return Math.max(1, count ?? 1);
  } catch {
    return 1;
  }
}

async function lastSentAt(supabase: any, groupKey: string): Promise<string | null> {
  try {
    const { data } = await supabase
      .from("retention_alert_dispatches")
      .select("created_at")
      .eq("group_key", groupKey)
      .eq("ok", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return data?.created_at ?? null;
  } catch {
    return null;
  }
}

async function logDispatch(supabase: any, row: Record<string, unknown>): Promise<void> {
  try {
    await supabase.from("retention_alert_dispatches").insert(row);
  } catch {
    /* registro de alerta é best-effort */
  }
}

async function postSlack(url: string, text: string): Promise<{ ok: boolean; error: string | null }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** E-mail é entregue pela fila interna (política do app: sem e-mail externo). */
async function queueInternal(
  supabase: any,
  args: { subject: string; body: string; correlationId: string; payload: Record<string, unknown> },
): Promise<{ ok: boolean; error: string | null }> {
  try {
    const { data: admins, error } = await supabase
      .from("user_roles")
      .select("user_id")
      .eq("role", "admin");
    if (error) return { ok: false, error: error.message };
    const list = (admins ?? []) as Array<{ user_id: string }>;
    if (!list.length) return { ok: false, error: "nenhum admin para notificar" };
    const rows = list.map((a) => ({
      user_id: a.user_id,
      kind: "retention_cleanup_alert",
      sender: "retention-cleanup",
      subject: args.subject,
      body: args.body,
      correlation_id: args.correlationId,
      payload: args.payload as any,
      status: "pending",
    }));
    const { error: insErr } = await supabase.from("app_notification_queue").insert(rows);
    if (insErr) return { ok: false, error: insErr.message };
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Avalia e envia o alerta da execução. Retorna o resultado para logs/testes.
 * `settingsOverride` permite testes e o "enviar teste" do Admin.
 */
export async function dispatchRetentionAlert(
  supabase: any,
  row: RetentionRunRow,
  settingsOverride?: RetentionAlertSettings,
): Promise<DispatchResult> {
  const settings = settingsOverride ?? (await loadSettings(supabase));
  const groupKey = groupKeyForRun(row, settings);
  const occurrences = await countOccurrences(supabase, row, settings);
  const decision = decideRetentionDispatch({
    row,
    settings,
    occurrences,
    lastSentAt: await lastSentAt(supabase, groupKey),
  });
  const msg = buildRetentionAlertMessage(row, decision.severity, occurrences, settings);

  if (!decision.send) {
    if (decision.reason !== "healthy") {
      await logDispatch(supabase, {
        run_id: row.id,
        correlation_id: row.correlation_id,
        group_key: groupKey,
        severity: decision.severity,
        channel: "none",
        occurrences,
        error_summary: msg.errorSummary,
        ok: false,
        suppressed_reason: decision.reason,
        payload: msg.payload as any,
      });
    }
    return {
      sent: false,
      reason: decision.reason,
      severity: decision.severity,
      occurrences,
      channels: [],
    };
  }

  const channels: DispatchResult["channels"] = [];

  if (settings.slack_webhook_url) {
    const res = await postSlack(settings.slack_webhook_url, msg.text);
    channels.push({ channel: "slack", ok: res.ok, error: res.error });
    await logDispatch(supabase, {
      run_id: row.id,
      correlation_id: row.correlation_id,
      group_key: groupKey,
      severity: decision.severity,
      channel: "slack",
      occurrences,
      error_summary: msg.errorSummary,
      ok: res.ok,
      error: res.error,
      payload: msg.payload as any,
    });
  }

  if (settings.email_to || settings.internal_enabled) {
    const res = await queueInternal(supabase, {
      subject: settings.email_to ? `${msg.subject} → ${settings.email_to}` : msg.subject,
      body: msg.text,
      correlationId: row.correlation_id,
      payload: { ...msg.payload, email_to: settings.email_to },
    });
    channels.push({ channel: settings.email_to ? "email" : "internal", ok: res.ok, error: res.error });
    await logDispatch(supabase, {
      run_id: row.id,
      correlation_id: row.correlation_id,
      group_key: groupKey,
      severity: decision.severity,
      channel: settings.email_to ? "email" : "internal",
      occurrences,
      error_summary: msg.errorSummary,
      ok: res.ok,
      error: res.error,
      payload: msg.payload as any,
    });
  }

  return {
    sent: channels.some((c) => c.ok),
    reason: null,
    severity: decision.severity,
    occurrences,
    channels,
  };
}
