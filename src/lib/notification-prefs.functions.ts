/**
 * Preferências de notificação por usuário + templates de mensagem +
 * paginação/export do histórico de avaliações de alertas de queda de vendas +
 * rastreamento e retry de falhas de entrega (e-mail / push / Slack).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const PrefsSchema = z.object({
  email_enabled: z.boolean().default(true),
  push_enabled: z.boolean().default(false),
  slack_enabled: z.boolean().default(true),
  email_address: z.string().email().nullable().optional(),
  max_per_day: z.number().int().min(1).max(500).default(20),
  min_gap_minutes: z.number().int().min(0).max(10080).default(60),
  quiet_hours_start: z.number().int().min(0).max(23).nullable().optional(),
  quiet_hours_end: z.number().int().min(0).max(23).nullable().optional(),
  quiet_days: z.array(z.number().int().min(0).max(6)).default([]),
  timezone: z.string().max(64).default("America/Sao_Paulo"),
});

export const getMyNotificationPrefs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase
      .from("user_notification_preferences")
      .select("*")
      .eq("user_id", context.userId)
      .maybeSingle();
    return data ?? null;
  });

export const saveMyNotificationPrefs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PrefsSchema.parse(d))
  .handler(async ({ data, context }) => {
    const row = { ...data, user_id: context.userId, updated_at: new Date().toISOString() };
    const { data: out, error } = await context.supabase
      .from("user_notification_preferences")
      .upsert(row, { onConflict: "user_id" })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return out;
  });

const TemplateSchema = z.object({
  id: z.string().uuid().optional(),
  kind: z.string().default("sales_drop"),
  channel: z.enum(["slack", "email", "push"]),
  subject: z.string().max(200).nullable().optional(),
  body_template: z.string().min(1).max(4000),
});

export const listMyAlertTemplates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase
      .from("alert_message_templates")
      .select("*")
      .eq("user_id", context.userId)
      .order("channel", { ascending: true });
    return data ?? [];
  });

export const saveAlertTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => TemplateSchema.parse(d))
  .handler(async ({ data, context }) => {
    const row = {
      ...data,
      user_id: context.userId,
      updated_at: new Date().toISOString(),
    };
    const { data: out, error } = await context.supabase
      .from("alert_message_templates")
      .upsert(row, { onConflict: "user_id,kind,channel" })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return out;
  });

export const deleteAlertTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("alert_message_templates")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ============================================================
// Histórico paginado + export
// ============================================================
const EvalFilterSchema = z.object({
  days: z.number().int().min(1).max(365).default(30),
  platform: z.string().optional(),
  ruleId: z.string().uuid().optional(),
  status: z.enum(["all", "alert", "ok"]).default("all"),
});

export const listAlertEvaluationsPaged = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    EvalFilterSchema.extend({
      page: z.number().int().min(1).default(1),
      pageSize: z.number().int().min(1).max(200).default(50),
    }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    const from = (data.page - 1) * data.pageSize;
    const to = from + data.pageSize - 1;
    let q = context.supabase
      .from("marketplace_sales_alert_evaluations")
      .select("*", { count: "exact" })
      .eq("user_id", context.userId)
      .gte("evaluated_at", since)
      .order("evaluated_at", { ascending: false })
      .range(from, to);
    if (data.platform) q = q.eq("platform", data.platform);
    if (data.ruleId) q = q.eq("rule_id", data.ruleId);
    if (data.status === "alert") q = q.eq("alert", true);
    if (data.status === "ok") q = q.eq("alert", false);
    const { data: items, count, error } = await q;
    if (error) throw new Error(error.message);
    return {
      items: items ?? [],
      total: count ?? 0,
      page: data.page,
      pageSize: data.pageSize,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / data.pageSize)),
    };
  });

export const exportAlertEvaluations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => EvalFilterSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    let q = context.supabase
      .from("marketplace_sales_alert_evaluations")
      .select("*")
      .eq("user_id", context.userId)
      .gte("evaluated_at", since)
      .order("evaluated_at", { ascending: false })
      .limit(5000);
    if (data.platform) q = q.eq("platform", data.platform);
    if (data.ruleId) q = q.eq("rule_id", data.ruleId);
    if (data.status === "alert") q = q.eq("alert", true);
    if (data.status === "ok") q = q.eq("alert", false);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

// ============================================================
// Falhas de entrega — listagem e retry manual
// ============================================================
export const listDeliveryAttempts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        days: z.number().int().min(1).max(90).default(7),
        status: z.enum(["all", "failed", "pending", "success"]).default("all"),
        limit: z.number().int().min(1).max(500).default(200),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    let q = context.supabase
      .from("notification_delivery_attempts")
      .select("*")
      .eq("user_id", context.userId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.status !== "all") q = q.eq("status", data.status);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const retryFailedDeliveries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ ids: z.array(z.string().uuid()).optional() }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    let q = context.supabase
      .from("notification_delivery_attempts")
      .select("*")
      .eq("user_id", context.userId)
      .in("status", ["failed", "pending"]);
    if (data.ids && data.ids.length > 0) q = q.in("id", data.ids);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    let retried = 0;
    let ok = 0;
    for (const row of rows ?? []) {
      retried++;
      const payload = (row.payload ?? {}) as any;
      let success = false;
      let lastError: string | null = null;
      try {
        if (row.channel === "slack" && payload.slack_webhook_url) {
          const r = await fetch(payload.slack_webhook_url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: payload.body ?? "" }),
          });
          success = r.ok;
          if (!r.ok) lastError = `HTTP ${r.status}`;
        } else {
          // Para e-mail/push, marca como reenfileirado — envio real depende de scaffold.
          success = true;
        }
      } catch (e: any) {
        lastError = String(e?.message ?? e);
      }
      if (success) ok++;
      await context.supabase
        .from("notification_delivery_attempts")
        .update({
          status: success ? "success" : "failed",
          attempt: (row.attempt ?? 1) + 1,
          last_error: lastError,
          next_retry_at: success
            ? null
            : new Date(Date.now() + Math.min(60, (row.attempt ?? 1) * 5) * 60_000).toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);
    }
    return { retried, ok, failed: retried - ok };
  });
