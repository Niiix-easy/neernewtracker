/**
 * Server functions para regras de alerta, notificações (Slack/Email) e
 * consulta/export do audit log de replays. Todas exigem admin.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function requireAdmin(context: { userId: string; supabase: { rpc: (fn: string, args: unknown) => Promise<{ data: unknown; error: unknown }> } }) {
  const { data, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId, _role: "admin",
  });
  if (error) throw new Error("role_check_failed");
  if (!data) throw new Error("forbidden");
}

// ---------- Alert Rules ----------
const RuleInputSchema = z.object({
  id: z.string().uuid().optional(),
  kind: z.enum(["hmac_invalid", "persist_error", "duplicate", "rate_limited"]),
  provider: z.string().max(50).nullable().optional(),
  ip: z.string().max(64).nullable().optional(),
  threshold: z.number().int().min(1).max(10_000),
  window_min: z.number().int().min(1).max(1440),
  severity: z.enum(["info", "warning", "critical"]),
  enabled: z.boolean(),
  notify_slack: z.boolean(),
  notify_email: z.boolean(),
});

export const listAlertRules = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { data, error } = await context.supabase
      .from("webhook_alert_rules")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const upsertAlertRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => RuleInputSchema.parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const payload = {
      kind: data.kind,
      provider: data.provider || null,
      ip: data.ip || null,
      threshold: data.threshold,
      window_min: data.window_min,
      severity: data.severity,
      enabled: data.enabled,
      notify_slack: data.notify_slack,
      notify_email: data.notify_email,
      created_by: context.userId,
    };
    if (data.id) {
      const { error } = await context.supabase.from("webhook_alert_rules").update(payload).eq("id", data.id);
      if (error) throw new Error(error.message);
      return { ok: true, id: data.id };
    }
    const { data: row, error } = await context.supabase.from("webhook_alert_rules").insert(payload).select("id").single();
    if (error) throw new Error(error.message);
    return { ok: true, id: row.id };
  });

export const deleteAlertRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { error } = await context.supabase.from("webhook_alert_rules").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ---------- Notification config ----------
const NotifyConfigSchema = z.object({
  notifications_enabled: z.boolean(),
  slack_webhook_url: z.string().url().max(500).nullable().or(z.literal("")),
  email_recipients: z.array(z.string().email()).max(50),
  min_severity: z.enum(["info", "warning", "critical"]),
  notification_cooldown_min: z.number().int().min(1).max(1440),
});

export const fetchNotificationConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { data } = await context.supabase
      .from("webhook_settings")
      .select("notifications_enabled, slack_webhook_url, email_recipients, min_severity, notification_cooldown_min")
      .eq("id", "00000000-0000-0000-0000-000000000001")
      .maybeSingle();
    return {
      notifications_enabled: !!data?.notifications_enabled,
      slack_webhook_url: data?.slack_webhook_url ?? "",
      email_recipients: (data?.email_recipients as string[] | null) ?? [],
      min_severity: (data?.min_severity ?? "warning") as "info" | "warning" | "critical",
      notification_cooldown_min: data?.notification_cooldown_min ?? 10,
    };
  });

export const updateNotificationConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => NotifyConfigSchema.parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("webhook_settings")
      .update({
        notifications_enabled: data.notifications_enabled,
        slack_webhook_url: data.slack_webhook_url ? data.slack_webhook_url : null,
        email_recipients: data.email_recipients,
        min_severity: data.min_severity,
        notification_cooldown_min: data.notification_cooldown_min,
        updated_by: context.userId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", "00000000-0000-0000-0000-000000000001");
    if (error) throw new Error(error.message);
    const { invalidateSettingsCache } = await import("@/lib/webhook-persistence.server");
    invalidateSettingsCache();
    return { ok: true };
  });

export const runNotificationEvaluation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { evaluateAndNotify } = await import("@/lib/webhook-notifications.server");
    return evaluateAndNotify();
  });

export const sendNotificationTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { sendTestNotification } = await import("@/lib/webhook-notifications.server");
    return sendTestNotification();
  });

// ---------- Replay Audit (query + export) ----------
const ReplayQuerySchema = z.object({
  correlationId: z.string().max(200).optional(),
  provider: z.string().max(50).optional(),
  status: z.string().max(50).optional(),
  actor: z.string().max(200).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  sortBy: z.enum(["started_at", "provider", "status", "correlation_id"]).optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(1).max(200).optional(),
});

export const queryReplayAuditFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => ReplayQuerySchema.parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { queryReplayAudit } = await import("@/lib/webhook-replay-audit.server");
    return queryReplayAudit(data);
  });

export const fetchAllReplayAuditFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => ReplayQuerySchema.omit({ page: true, pageSize: true }).parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { fetchAllReplayAudit } = await import("@/lib/webhook-replay-audit.server");
    return fetchAllReplayAudit(data);
  });
