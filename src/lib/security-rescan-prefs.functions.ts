/**
 * MÓDULO INDEPENDENTE — Server functions das preferências de notificação do
 * re-scan de segurança. Cada usuário lê/salva apenas as próprias preferências
 * (RLS por `user_id`).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  RESCAN_FREQUENCIES,
  RESCAN_SEVERITIES,
  decideRescanNotification,
  describePrefs,
  normalizeRescanPrefs,
  type RescanNotifyPrefs,
} from "@/lib/security-rescan-prefs";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "slack_enabled,slack_webhook_url,email_enabled,email_address,internal_enabled,min_severity,frequency,quiet_hours_start,quiet_hours_end,quiet_days,timezone,last_notified_at";

const PrefsSchema = z.object({
  slack_enabled: z.boolean().default(false),
  slack_webhook_url: z.string().max(500).nullable().default(null),
  email_enabled: z.boolean().default(false),
  email_address: z.string().max(200).nullable().default(null),
  internal_enabled: z.boolean().default(true),
  min_severity: z.enum(RESCAN_SEVERITIES).default("warn"),
  frequency: z.enum(RESCAN_FREQUENCIES).default("immediate"),
  quiet_hours_start: z.number().int().min(0).max(23).nullable().default(null),
  quiet_hours_end: z.number().int().min(0).max(23).nullable().default(null),
  quiet_days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  timezone: z.string().max(64).default("America/Sao_Paulo"),
});

export const getRescanNotifyPrefs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await (context.supabase as any)
      .from("security_rescan_notify_prefs")
      .select(COLUMNS)
      .eq("user_id", context.userId)
      .maybeSingle();
    const prefs = normalizeRescanPrefs(data ?? null);
    return { prefs, summary: describePrefs(prefs) };
  });

export const saveRescanNotifyPrefs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PrefsSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const row = {
      user_id: context.userId,
      slack_enabled: data.slack_enabled,
      slack_webhook_url: data.slack_webhook_url?.trim() ? data.slack_webhook_url.trim() : null,
      email_enabled: data.email_enabled,
      email_address: data.email_address?.trim() ? data.email_address.trim() : null,
      internal_enabled: data.internal_enabled,
      min_severity: data.min_severity,
      frequency: data.frequency,
      quiet_hours_start: data.quiet_hours_start,
      quiet_hours_end: data.quiet_hours_end,
      quiet_days: data.quiet_days,
      timezone: data.timezone,
    };
    const { error } = await (context.supabase as any)
      .from("security_rescan_notify_prefs")
      .upsert(row, { onConflict: "user_id" });
    if (error) throw new Error(error.message);
    const prefs = normalizeRescanPrefs(row as Partial<RescanNotifyPrefs>);
    return { ok: true, prefs, summary: describePrefs(prefs) };
  });

/** Prévia: o que aconteceria com um achado dessa severidade agora. */
export const previewRescanNotification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        severity: z.enum(RESCAN_SEVERITIES).default("warn"),
        findings: z.number().int().min(0).max(1000).default(1),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { data: row } = await (context.supabase as any)
      .from("security_rescan_notify_prefs")
      .select(COLUMNS)
      .eq("user_id", context.userId)
      .maybeSingle();
    const prefs = normalizeRescanPrefs(row ?? null);
    const decision = decideRescanNotification(prefs, {
      severity: data.severity,
      findings: data.findings,
    });
    return { decision, summary: describePrefs(prefs) };
  });

/** Envia um alerta de teste nos canais configurados pelo próprio usuário. */
export const sendRescanNotifyTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: row } = await (context.supabase as any)
      .from("security_rescan_notify_prefs")
      .select(COLUMNS)
      .eq("user_id", context.userId)
      .maybeSingle();
    const prefs = normalizeRescanPrefs(row ?? null);
    const correlationId = `rescan-test-${Date.now().toString(36)}`;
    const results: Array<{ channel: string; ok: boolean; error: string | null }> = [];

    if (prefs.slack_enabled && prefs.slack_webhook_url) {
      try {
        const res = await fetch(prefs.slack_webhook_url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `🔔 Teste de alerta do re-scan de segurança\nCorrelation id: ${correlationId}\n${describePrefs(prefs)}`,
          }),
        });
        results.push({ channel: "slack", ok: res.ok, error: res.ok ? null : `HTTP ${res.status}` });
      } catch (e) {
        results.push({ channel: "slack", ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }

    if (prefs.internal_enabled || (prefs.email_enabled && prefs.email_address)) {
      const { error } = await (context.supabase as any).from("app_notification_queue").insert({
        user_id: context.userId,
        kind: "security_rescan_test",
        sender: "security-rescan",
        subject: "Teste de alerta do re-scan de segurança",
        body: `Preferências atuais: ${describePrefs(prefs)}`,
        correlation_id: correlationId,
        status: "pending",
      });
      results.push({
        channel: prefs.email_enabled ? "email" : "internal",
        ok: !error,
        error: error?.message ?? null,
      });
    }

    if (!results.length) {
      return { sent: false, correlationId, channels: results, reason: "nenhum_canal_ativo" };
    }

    await (context.supabase as any)
      .from("security_rescan_notify_prefs")
      .update({ last_notified_at: new Date().toISOString() })
      .eq("user_id", context.userId);

    return {
      sent: results.some((r) => r.ok),
      correlationId,
      channels: results,
      reason: null as string | null,
    };
  });
