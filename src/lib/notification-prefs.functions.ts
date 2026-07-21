/**
 * Preferências de notificação por usuário + templates de mensagem +
 * paginação do histórico de avaliações de alertas de queda de vendas.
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
  min_cooldown_minutes: z.number().int().min(0).max(10080).default(60),
  quiet_hours_start: z.number().int().min(0).max(23).nullable().optional(),
  quiet_hours_end: z.number().int().min(0).max(23).nullable().optional(),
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
  subject_template: z.string().max(200).nullable().optional(),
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
// Histórico paginado das avaliações
// ============================================================
export const listAlertEvaluationsPaged = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(200).default(50),
        days: z.number().int().min(1).max(365).default(30),
        platform: z.string().optional(),
        ruleId: z.string().uuid().optional(),
        status: z.enum(["all", "alert", "ok"]).default("all"),
      })
      .parse(d ?? {}),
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
