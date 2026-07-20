/**
 * Server functions para regras de alerta, notificações (Slack/Email) e
 * consulta/export do audit log de replays. Todas exigem admin.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";

// Type-safe helper para o context tipado do middleware.
type Ctx = { userId: string; supabase: { rpc: (fn: "has_role", args: { _user_id: string; _role: "admin" | "user" }) => Promise<{ data: boolean | null; error: { message: string } | null }> } };

async function ensureAdmin(context: Ctx) {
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

export type AlertRuleRow = {
  id: string;
  kind: string;
  provider: string | null;
  ip: string | null;
  threshold: number;
  window_min: number;
  severity: string;
  enabled: boolean;
  notify_slack: boolean;
  notify_email: boolean;
  created_at: string;
  updated_at: string;
};

export const listAlertRules = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AlertRuleRow[]> => {
    await ensureAdmin(context as unknown as Ctx);
    const { data, error } = await context.supabase
      .from("webhook_alert_rules")
      .select("id, kind, provider, ip, threshold, window_min, severity, enabled, notify_slack, notify_email, created_at, updated_at")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as AlertRuleRow[];
  });

export const upsertAlertRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => RuleInputSchema.parse(i))
  .handler(async ({ data, context }): Promise<{ ok: boolean; id: string }> => {
    await ensureAdmin(context as unknown as Ctx);
    // Normalização: strings vazias → null, trims.
    const provider = data.provider ? String(data.provider).trim().toLowerCase() || null : null;
    const ip = data.ip ? String(data.ip).trim() || null : null;

    // Duplicata: mesma tupla (kind, provider, ip) já existente para outro id?
    const dupQ = context.supabase.from("webhook_alert_rules").select("id").eq("kind", data.kind);
    const dupWithProv = provider ? dupQ.eq("provider", provider) : dupQ.is("provider", null);
    const { data: dup } = await (ip ? dupWithProv.eq("ip", ip) : dupWithProv.is("ip", null));
    if (dup && dup.length > 0 && !dup.every((r) => r.id === data.id)) {
      throw new Error("duplicate_rule: já existe regra para este tipo/provider/ip");
    }

    const payload = {
      kind: data.kind, provider, ip,
      threshold: data.threshold, window_min: data.window_min,
      severity: data.severity, enabled: data.enabled,
      notify_slack: data.notify_slack, notify_email: data.notify_email,
      created_by: context.userId,
    };
    const { recordAlertConfigAudit } = await import("@/lib/webhook-audit-config.server");
    const actorEmail = (context.claims as { email?: string } | undefined)?.email ?? null;
    const operationId = crypto.randomUUID();

    if (data.id) {
      const { data: before } = await context.supabase.from("webhook_alert_rules")
        .select("*").eq("id", data.id).maybeSingle();
      const { error } = await context.supabase.from("webhook_alert_rules").update(payload).eq("id", data.id);
      if (error) throw new Error(error.message);
      await recordAlertConfigAudit({
        action: "update", entity: "alert_rule", entityId: data.id,
        actorUserId: context.userId, actorEmail,
        kind: data.kind, provider, targetIp: ip, severity: data.severity,
        before, after: payload, operationId,
      });
      return { ok: true, id: data.id };
    }
    const { data: row, error } = await context.supabase.from("webhook_alert_rules").insert(payload).select("id").single();
    if (error) throw new Error(error.message);
    await recordAlertConfigAudit({
      action: "create", entity: "alert_rule", entityId: row.id,
      actorUserId: context.userId, actorEmail,
      kind: data.kind, provider, targetIp: ip, severity: data.severity,
      before: null, after: payload, operationId,
    });
    return { ok: true, id: row.id };
  });

export const deleteAlertRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    await ensureAdmin(context as unknown as Ctx);
    const { data: before } = await context.supabase.from("webhook_alert_rules")
      .select("*").eq("id", data.id).maybeSingle();
    const { error } = await context.supabase.from("webhook_alert_rules").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    const { recordAlertConfigAudit } = await import("@/lib/webhook-audit-config.server");
    const actorEmail = (context.claims as { email?: string } | undefined)?.email ?? null;
    await recordAlertConfigAudit({
      action: "delete", entity: "alert_rule", entityId: data.id,
      actorUserId: context.userId, actorEmail,
      kind: (before?.kind as string) ?? null,
      provider: (before?.provider as string) ?? null,
      targetIp: (before?.ip as string) ?? null,
      severity: (before?.severity as string) ?? null,
      before, after: null,
      operationId: crypto.randomUUID(),
    });
    return { ok: true };
  });

// ---------- Notification config ----------
const NotifyConfigSchema = z.object({
  notifications_enabled: z.boolean(),
  slack_webhook_url: z.string().max(500).nullable().transform((v) => (v && v.length ? v : null)).pipe(z.string().url().nullable()),
  email_recipients: z.array(z.string().email()).max(50),
  min_severity: z.enum(["info", "warning", "critical"]),
  notification_cooldown_min: z.number().int().min(1).max(1440),
});

export type NotifyConfig = {
  notifications_enabled: boolean;
  slack_webhook_url: string;
  email_recipients: string[];
  min_severity: "info" | "warning" | "critical";
  notification_cooldown_min: number;
};

export const fetchNotificationConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<NotifyConfig> => {
    await ensureAdmin(context as unknown as Ctx);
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
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    await ensureAdmin(context as unknown as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: before } = await supabaseAdmin
      .from("webhook_settings")
      .select("notifications_enabled, slack_webhook_url, email_recipients, min_severity, notification_cooldown_min")
      .eq("id", "00000000-0000-0000-0000-000000000001").maybeSingle();
    const after = {
      notifications_enabled: data.notifications_enabled,
      slack_webhook_url: data.slack_webhook_url,
      email_recipients: data.email_recipients,
      min_severity: data.min_severity,
      notification_cooldown_min: data.notification_cooldown_min,
    };
    const { error } = await supabaseAdmin
      .from("webhook_settings")
      .update({ ...after, updated_by: context.userId, updated_at: new Date().toISOString() })
      .eq("id", "00000000-0000-0000-0000-000000000001");
    if (error) throw new Error(error.message);
    const { invalidateSettingsCache } = await import("@/lib/webhook-persistence.server");
    invalidateSettingsCache();
    const { recordAlertConfigAudit } = await import("@/lib/webhook-audit-config.server");
    const actorEmail = (context.claims as { email?: string } | undefined)?.email ?? null;
    await recordAlertConfigAudit({
      action: "update", entity: "notification_config",
      actorUserId: context.userId, actorEmail,
      severity: data.min_severity,
      before, after,
      operationId: crypto.randomUUID(),
    });
    return { ok: true };
  });

export const runNotificationEvaluation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await ensureAdmin(context as unknown as Ctx);
    const { evaluateAndNotify } = await import("@/lib/webhook-notifications.server");
    return evaluateAndNotify();
  });

export const sendNotificationTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ slack: { ok: boolean; error?: string } | null; email: { ok: boolean; error?: string } | null }> => {
    await ensureAdmin(context as unknown as Ctx);
    const { sendTestNotification } = await import("@/lib/webhook-notifications.server");
    return sendTestNotification();
  });

export const sendSlackUrlTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ url: z.string().min(1).max(500) }).parse(i))
  .handler(async ({ data, context }): Promise<{ ok: boolean; error?: string; status?: number }> => {
    await ensureAdmin(context as unknown as Ctx);
    const { sendSlackTestToUrl } = await import("@/lib/webhook-notifications.server");
    return sendSlackTestToUrl(data.url);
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

export type ReplayAuditItem = {
  id: string;
  correlation_id: string;
  provider: string;
  failed_id: string | null;
  idempotency_key: string | null;
  actor_user_id: string | null;
  actor_email: string | null;
  actor_via: string;
  source: string;
  started_at: string;
  finished_at: string | null;
  status: string | null;
  http_status: number | null;
  duration_ms: number | null;
  error: string | null;
  result_detail: Json | null;
};

export const queryReplayAuditFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => ReplayQuerySchema.parse(i))
  .handler(async ({ data, context }): Promise<{
    items: ReplayAuditItem[]; total: number; page: number; pageSize: number; totalPages: number;
  }> => {
    await ensureAdmin(context as unknown as Ctx);
    const { queryReplayAudit } = await import("@/lib/webhook-replay-audit.server");
    const r = await queryReplayAudit(data);
    return { ...r, items: r.items as ReplayAuditItem[] };
  });

export const fetchAllReplayAuditFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => ReplayQuerySchema.omit({ page: true, pageSize: true }).parse(i))
  .handler(async ({ data, context }): Promise<ReplayAuditItem[]> => {
    await ensureAdmin(context as unknown as Ctx);
    const { fetchAllReplayAudit } = await import("@/lib/webhook-replay-audit.server");
    const rows = await fetchAllReplayAudit(data);
    return rows as ReplayAuditItem[];
  });

// ---------- Cooldowns / Delivery failures / Config audit ----------
export const getActiveCooldownsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await ensureAdmin(context as unknown as Ctx);
    const { getActiveCooldowns } = await import("@/lib/webhook-notifications.server");
    return getActiveCooldowns();
  });

export const listDeliveryFailuresFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({
    onlyOpen: z.boolean().optional(),
    limit: z.number().int().min(1).max(500).optional(),
  }).parse(i))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as unknown as Ctx);
    const { listDeliveryFailures } = await import("@/lib/webhook-notifications.server");
    return listDeliveryFailures(data);
  });

export const getDeliveryTimelineFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ failureId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as unknown as Ctx);
    const { getDeliveryTimeline } = await import("@/lib/webhook-notifications.server");
    return getDeliveryTimeline(data.failureId);
  });

const ConfigAuditQuerySchema = z.object({
  entity: z.enum(["alert_rule", "notification_config"]).optional(),
  action: z.enum(["create", "update", "delete"]).optional(),
  provider: z.string().max(50).optional(),
  actor: z.string().max(200).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(1).max(200).optional(),
  q: z.string().max(200).optional(),
  qMode: z.enum(["and", "or"]).optional(),
  operationId: z.string().uuid().optional(),
});

export const queryConfigAuditFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => ConfigAuditQuerySchema.parse(i))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as unknown as Ctx);
    const { queryConfigAudit } = await import("@/lib/webhook-audit-config.server");
    return queryConfigAudit(data);
  });

export const fetchAllConfigAuditFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => ConfigAuditQuerySchema.parse(i))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as unknown as Ctx);
    const { queryConfigAudit } = await import("@/lib/webhook-audit-config.server");
    const all: Awaited<ReturnType<typeof queryConfigAudit>>["items"] = [];
    for (let p = 1; p < 100; p++) {
      const r = await queryConfigAudit({ ...data, page: p, pageSize: 200 });
      all.push(...r.items);
      if (p >= r.totalPages) break;
    }
    return all;
  });

export const listRecurringFailuresFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({
    threshold: z.number().int().min(1).max(1000).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }).parse(i))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as unknown as Ctx);
    const { listRecurringFailures } = await import("@/lib/webhook-notifications.server");
    return listRecurringFailures(data);
  });

export const listActorTrailFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({
    actor: z.string().max(200).optional(),
    operationId: z.string().uuid().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  }).parse(i))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as unknown as Ctx);
    const { listActorTrail } = await import("@/lib/webhook-audit-config.server");
    return listActorTrail(data);
  });

/**
 * Reenvia manualmente a notificação de uma falha recorrente e registra
 * a tentativa como um subscription_event do admin executor
 * (event_type='notification_retry', reason=resultado detalhado).
 */
export const resendRecurringFailureFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ failureId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context as unknown as Ctx);
    const { resendRecurringFailure } = await import("@/lib/webhook-notifications.server");
    const result = await resendRecurringFailure(data.failureId);

    // Registrar tentativa em subscription_events (auditoria cross-módulo).
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const outcome = result.ok ? "sent" : "failed";
      const detail = result.slack
        ? `slack:${result.slack.ok ? "ok" : `err:${result.slack.error ?? "?"}`}`
        : result.email
          ? `email:${result.email.ok ? "ok" : `err:${result.email.error ?? "?"}`}`
          : "no_channel";
      const eventId = `notif_retry_${data.failureId}_${Date.now()}`;
      await supabaseAdmin.from("subscription_events").insert({
        user_id: (context as unknown as Ctx).userId,
        stripe_event_id: eventId,
        stripe_subscription_id: "system",
        stripe_customer_id: "system",
        event_type: "notification_retry",
        status: outcome,
        reason: `failure=${data.failureId} kind=${result.failure?.kind ?? "?"} channel=${result.failure?.channel ?? "?"} ${detail}`,
        raw: JSON.parse(JSON.stringify(result)) as Json,
      });
    } catch (e) {
      console.warn("subscription_events insert (notification_retry) failed:", (e as Error).message);
    }

    return result;
  });

