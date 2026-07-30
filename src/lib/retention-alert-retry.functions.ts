/**
 * MÓDULO INDEPENDENTE — Server functions da fila de retentativas dos alertas
 * de retenção (Slack / e-mail interno) com espera progressiva (backoff).
 *
 * Somente admin. Cada tentativa registra o resultado por correlation id.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import {
  applyAttempt,
  isDue,
  summarizeRetryQueue,
  type RetryQueueItem,
} from "@/lib/retention-alert-retry";
import { normalizeAlertSettings } from "@/lib/retention-alert-policy";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,dispatch_id,run_id,correlation_id,group_key,channel,severity,subject,body,attempt_no,max_attempts,status,next_attempt_at,backoff_ms,last_error,simulated,created_at,updated_at";

const ListSchema = z.object({
  status: z.enum(["pending", "sent", "failed", "exhausted", "canceled"]).optional(),
  correlationId: z.string().max(120).optional(),
  channel: z.string().max(40).optional(),
  limit: z.number().int().min(1).max(300).default(100),
});

export const listRetentionAlertRetries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ListSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = (context.supabase as any)
      .from("retention_alert_retry_queue")
      .select(COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.status) q = q.eq("status", data.status);
    if (data.channel) q = q.eq("channel", data.channel);
    if (data.correlationId) q = q.ilike("correlation_id", `%${data.correlationId}%`);
    const { data: rows, error } = await q;
    if (error) return { rows: [] as RetryQueueItem[], stats: summarizeRetryQueue([]), error: error.message };
    const list = (rows ?? []) as RetryQueueItem[];
    return { rows: list, stats: summarizeRetryQueue(list), error: null as string | null };
  });

async function deliver(
  supabase: any,
  item: RetryQueueItem,
  slackUrl: string | null,
): Promise<{ ok: boolean; error: string | null }> {
  if (item.channel === "slack") {
    if (!slackUrl) return { ok: false, error: "webhook do Slack não configurado" };
    try {
      const res = await fetch(slackUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: `${item.subject}\n${item.body}` }),
      });
      return { ok: res.ok, error: res.ok ? null : `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  // e-mail/interno → fila interna de notificações
  try {
    const { data: admins, error } = await supabase.from("user_roles").select("user_id").eq("role", "admin");
    if (error) return { ok: false, error: error.message };
    const list = (admins ?? []) as Array<{ user_id: string }>;
    if (!list.length) return { ok: false, error: "nenhum admin para notificar" };
    const { error: insErr } = await supabase.from("app_notification_queue").insert(
      list.map((a) => ({
        user_id: a.user_id,
        kind: "retention_cleanup_alert_retry",
        sender: "retention-cleanup",
        subject: item.subject,
        body: item.body,
        correlation_id: item.correlation_id,
        status: "pending",
      })),
    );
    return { ok: !insErr, error: insErr?.message ?? null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Processa as tentativas maduras (cron ou botão do Admin). */
export const processRetentionAlertRetries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ max: z.number().int().min(1).max(50).default(10) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: settingsRow } = await (context.supabase as any)
      .from("retention_alert_settings")
      .select("*")
      .eq("id", "default")
      .maybeSingle();
    const settings = normalizeAlertSettings(settingsRow ?? null);

    const { data: rows, error } = await (context.supabase as any)
      .from("retention_alert_retry_queue")
      .select(COLUMNS)
      .eq("status", "pending")
      .order("next_attempt_at", { ascending: true })
      .limit(data.max);
    if (error) return { processed: 0, sent: 0, requeued: 0, exhausted: 0, error: error.message, results: [] };

    const now = new Date();
    const due = ((rows ?? []) as RetryQueueItem[]).filter((i) => isDue(i, now));
    const results: Array<{ id: string; correlationId: string; channel: string; ok: boolean; status: string; error: string | null }> = [];

    for (const item of due) {
      const outcome = await deliver(context.supabase, item, settings.slack_webhook_url);
      const patch = applyAttempt(item, outcome, new Date());
      await (context.supabase as any)
        .from("retention_alert_retry_queue")
        .update(patch)
        .eq("id", item.id);
      results.push({
        id: item.id,
        correlationId: item.correlation_id,
        channel: item.channel,
        ok: outcome.ok,
        status: patch.status,
        error: patch.last_error,
      });
    }

    return {
      processed: results.length,
      sent: results.filter((r) => r.status === "sent").length,
      requeued: results.filter((r) => r.status === "pending").length,
      exhausted: results.filter((r) => r.status === "exhausted").length,
      error: null as string | null,
      results,
    };
  });

/** Reagenda imediatamente (zera o backoff) — para o admin forçar o reenvio. */
export const retryRetentionAlertNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await (context.supabase as any)
      .from("retention_alert_retry_queue")
      .update({ status: "pending", next_attempt_at: new Date().toISOString(), backoff_ms: 0 })
      .in("id", data.ids);
    if (error) throw new Error(error.message);
    return { ok: true, updated: data.ids.length };
  });

export const cancelRetentionAlertRetry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await (context.supabase as any)
      .from("retention_alert_retry_queue")
      .update({ status: "canceled" })
      .in("id", data.ids);
    if (error) throw new Error(error.message);
    return { ok: true, canceled: data.ids.length };
  });
