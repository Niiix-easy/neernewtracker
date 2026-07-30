/**
 * MÓDULO INDEPENDENTE — Server functions dos alertas do retention-cleanup.
 *
 * Configuração (severidade/limiar/janela/canais), histórico de envios e
 * disparo de teste. Somente admin (fail-closed via `assertAdmin`).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import {
  DEFAULT_RETENTION_ALERT_SETTINGS,
  RETENTION_ALERT_SEVERITIES,
  normalizeAlertSettings,
  type RetentionAlertSettings,
} from "@/lib/retention-alert-policy";
import type { RetentionRunRow } from "@/lib/retention-metrics";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type RetentionDispatchRow = {
  id: string;
  run_id: string | null;
  correlation_id: string;
  group_key: string;
  severity: string;
  channel: string;
  occurrences: number;
  error_summary: string | null;
  ok: boolean;
  error: string | null;
  suppressed_reason: string | null;
  created_at: string;
};

export const getRetentionAlertSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ settings: RetentionAlertSettings; error: string | null }> => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await (context.supabase as any)
      .from("retention_alert_settings")
      .select("*")
      .eq("id", "default")
      .maybeSingle();
    if (error) return { settings: DEFAULT_RETENTION_ALERT_SETTINGS, error: error.message };
    return { settings: normalizeAlertSettings(data ?? null), error: null };
  });

const SaveSchema = z.object({
  enabled: z.boolean(),
  slack_webhook_url: z.string().trim().max(600).nullable().optional(),
  email_to: z.string().trim().max(300).nullable().optional(),
  internal_enabled: z.boolean(),
  min_severity: z.enum(RETENTION_ALERT_SEVERITIES),
  cooldown_minutes: z.number().int().min(0).max(1440),
  group_window_minutes: z.number().int().min(5).max(1440),
  failure_threshold: z.number().int().min(1).max(50),
  admin_base_url: z.string().trim().max(300).nullable().optional(),
});

export const saveRetentionAlertSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SaveSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const patch = {
      ...data,
      slack_webhook_url: data.slack_webhook_url?.trim() || null,
      email_to: data.email_to?.trim() || null,
      admin_base_url: data.admin_base_url?.trim() || null,
      updated_by: context.userId,
    };
    const { error } = await (context.supabase as any)
      .from("retention_alert_settings")
      .update(patch)
      .eq("id", "default");
    if (error) throw new Error(error.message);
    try {
      await (context.supabase as any).from("admin_sensitive_audit").insert({
        actor_id: context.userId,
        action: "retention_alert_settings_save",
        route: "/admin/retention-alerts",
        target: "default",
        details: `severidade mínima ${data.min_severity}, limiar ${data.failure_threshold}`,
        payload: { ...patch, slack_webhook_url: patch.slack_webhook_url ? "[configurado]" : null } as any,
      });
    } catch {
      /* auditoria best-effort */
    }
    return { ok: true };
  });

const ListSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  severity: z.enum(RETENTION_ALERT_SEVERITIES).optional(),
  channel: z.string().max(40).optional(),
  onlySuppressed: z.boolean().default(false),
  limit: z.number().int().min(1).max(500).default(100),
});

export const listRetentionAlertDispatches = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ListSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = (context.supabase as any)
      .from("retention_alert_dispatches")
      .select(
        "id,run_id,correlation_id,group_key,severity,channel,occurrences,error_summary,ok,error,suppressed_reason,created_at",
      )
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    if (data.severity) q = q.eq("severity", data.severity);
    if (data.channel) q = q.eq("channel", data.channel);
    if (data.onlySuppressed) q = q.not("suppressed_reason", "is", null);
    const { data: rows, error } = await q;
    if (error) return { rows: [] as RetentionDispatchRow[], error: error.message };
    return { rows: (rows ?? []) as RetentionDispatchRow[], error: null as string | null };
  });

/** Dispara um alerta de teste usando a última execução com falha (ou sintética). */
export const sendRetentionAlertTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: settingsRow } = await (context.supabase as any)
      .from("retention_alert_settings")
      .select("*")
      .eq("id", "default")
      .maybeSingle();
    const settings = normalizeAlertSettings(settingsRow ?? null);

    const { data: last } = await (context.supabase as any)
      .from("retention_cleanup_runs")
      .select("*")
      .in("status", ["error", "partial"])
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const row: RetentionRunRow =
      (last as RetentionRunRow) ??
      ({
        id: "00000000-0000-0000-0000-000000000000",
        correlation_id: `ret-test-${Date.now().toString(36)}`,
        source: "manual",
        status: "error",
        started_at: new Date().toISOString(),
        finished_at: new Date().toISOString(),
        duration_ms: 0,
        deleted_total: 0,
        tables_ok: 0,
        tables_failed: 1,
        metrics: { tables: [{ table: "teste", deleted: 0, ok: false }] },
        error: "Alerta de teste disparado pelo Admin.",
        actor_id: context.userId,
        created_at: new Date().toISOString(),
      } as RetentionRunRow);

    const { dispatchRetentionAlert } = await import("@/lib/retention-alert-dispatch.server");
    // Ignora cooldown/limiar no teste para o admin validar os canais.
    const result = await dispatchRetentionAlert(context.supabase, row, {
      ...settings,
      enabled: true,
      cooldown_minutes: 0,
      failure_threshold: 1,
      min_severity: "info",
    });
    return result;
  });
