/**
 * Controles admin do auto-sync por marketplace:
 *  - Pausar/retomar auto-sync por conexão (persistido em marketplace_connections
 *    e auditado em admin_sensitive_audit).
 *  - Timeline cronológica de tentativas por integração com busca e filtros.
 *  - Configuração de thresholds e destinatários de alertas por (platform,
 *    category) em marketplace_sync_alert_configs.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (error) throw new Error("role_check_failed");
  if (!data) throw new Error("forbidden");
}

// ----- Pausar / retomar auto-sync ----------------------------------------

const PauseInput = z.object({
  connectionId: z.string().uuid(),
  paused: z.boolean(),
  reason: z.string().max(500).optional(),
});

export const setMarketplaceAutoSyncPaused = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PauseInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: conn, error: cErr } = await context.supabase
      .from("marketplace_connections")
      .select("id, platform, account_label, auto_sync_paused")
      .eq("id", data.connectionId)
      .maybeSingle();
    if (cErr) throw new Error(cErr.message);
    if (!conn) throw new Error("connection_not_found");

    const patch = data.paused
      ? {
          auto_sync_paused: true,
          auto_sync_paused_at: new Date().toISOString(),
          auto_sync_paused_reason: data.reason ?? null,
          auto_sync_paused_by: context.userId,
        }
      : {
          auto_sync_paused: false,
          auto_sync_paused_at: null,
          auto_sync_paused_reason: null,
          auto_sync_paused_by: null,
        };

    const { error } = await context.supabase
      .from("marketplace_connections")
      .update(patch)
      .eq("id", conn.id);
    if (error) throw new Error(error.message);

    await context.supabase.from("admin_sensitive_audit").insert({
      action: data.paused ? "marketplace_autosync_pause" : "marketplace_autosync_resume",
      actor_id: context.userId,
      route: "/admin/marketplace-status",
      target: "marketplace_connections",
      details: `${data.paused ? "Pausou" : "Retomou"} auto-sync — ${(conn as any).platform} / ${(conn as any).account_label}${data.reason ? ` (${data.reason})` : ""}`,
      payload: {
        connection_id: conn.id,
        platform: (conn as any).platform,
        previous_paused: !!(conn as any).auto_sync_paused,
        new_paused: data.paused,
        reason: data.reason ?? null,
        at: new Date().toISOString(),
      },
    });
    return { ok: true, paused: data.paused };
  });

// ----- Timeline por integração -------------------------------------------

const TimelineInput = z.object({
  connectionId: z.string().uuid(),
  category: z.enum(["auth", "rate_limit", "timeout", "validation", "network", "other", "any"]).default("any"),
  status: z.enum(["success", "failed", "pending", "running", "any"]).default("any"),
  search: z.string().max(200).optional(),
  sinceHours: z.number().int().min(1).max(24 * 90).default(24 * 7),
  limit: z.number().int().min(1).max(1000).default(200),
});

function categorizeError(msg: string | null | undefined): string {
  const m = (msg ?? "").toLowerCase();
  if (!m) return "other";
  if (/(401|403|unauthor|forbidden|token|invalid[_ ]?grant|api[_ ]?key|credential)/.test(m)) return "auth";
  if (/(429|rate[_ ]?limit|too many requests|quota)/.test(m)) return "rate_limit";
  if (/(timeout|timed out|etimedout|deadline)/.test(m)) return "timeout";
  if (/(validation|schema|invalid[_ ]?payload|zod|bad request|400)/.test(m)) return "validation";
  if (/(network|econnrefused|enotfound|fetch failed|socket|dns|5\d\d)/.test(m)) return "network";
  return "other";
}

export const listMarketplaceIntegrationTimeline = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => TimelineInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);

    const { data: conn, error: cErr } = await context.supabase
      .from("marketplace_connections")
      .select("id, platform, account_label, status, last_sync_at, auto_sync_paused, auto_sync_paused_at, auto_sync_paused_reason")
      .eq("id", data.connectionId)
      .maybeSingle();
    if (cErr) throw new Error(cErr.message);
    if (!conn) throw new Error("connection_not_found");

    const since = new Date(Date.now() - data.sinceHours * 3600 * 1000).toISOString();
    let q = context.supabase
      .from("marketplace_sync_runs")
      .select("id, status, kind, attempt, max_attempts, started_at, finished_at, duration_ms, error_message, next_retry_at, parent_run_id, orders_new, orders_updated, products_new, products_updated")
      .eq("connection_id", conn.id)
      .gte("started_at", since)
      .order("started_at", { ascending: false })
      .limit(data.limit);
    if (data.status !== "any") q = q.eq("status", data.status);
    if (data.search) q = q.ilike("error_message", `%${data.search}%`);
    const { data: runs, error } = await q;
    if (error) throw new Error(error.message);

    let items = (runs ?? []).map((r: any) => {
      const cat = r.status === "failed" ? categorizeError(r.error_message) : null;
      const recovery = r.status === "success" && (r.attempt ?? 1) > 1;
      return {
        id: r.id,
        status: r.status as string,
        kind: r.kind as string,
        attempt: r.attempt ?? 1,
        max_attempts: r.max_attempts ?? 1,
        started_at: r.started_at,
        finished_at: r.finished_at,
        duration_ms: r.duration_ms,
        error_message: r.error_message,
        next_retry_at: r.next_retry_at,
        parent_run_id: r.parent_run_id,
        orders_new: r.orders_new ?? 0,
        orders_updated: r.orders_updated ?? 0,
        products_new: r.products_new ?? 0,
        products_updated: r.products_updated ?? 0,
        category: cat,
        event: r.status === "failed" ? "error" : recovery ? "recovery" : r.status,
      };
    });
    if (data.category !== "any") {
      items = items.filter((i) => i.status === "failed" && i.category === data.category);
    }
    return { connection: conn, items, generatedAt: new Date().toISOString() };
  });

// ----- Alert configs por marketplace/categoria ---------------------------

const AlertConfigSchema = z.object({
  id: z.string().uuid().optional(),
  platform: z.string().min(1).max(64),
  category: z.enum(["auth", "rate_limit", "timeout", "validation", "network", "other", "any"]),
  threshold_24h: z.number().int().min(0).max(10000),
  min_severity: z.enum(["info", "warn", "error", "critical"]),
  slack_webhook_url: z.string().url().max(500).nullable().optional(),
  email_to: z.string().email().max(200).nullable().optional(),
  enabled: z.boolean().default(true),
});

export const listMarketplaceAlertConfigs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("marketplace_sync_alert_configs")
      .select("*")
      .order("platform", { ascending: true })
      .order("category", { ascending: true });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const upsertMarketplaceAlertConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => AlertConfigSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    if (!data.slack_webhook_url && !data.email_to) {
      throw new Error("Informe ao menos um destinatário: Slack webhook ou e-mail.");
    }
    const row = {
      platform: data.platform,
      category: data.category,
      threshold_24h: data.threshold_24h,
      min_severity: data.min_severity,
      slack_webhook_url: data.slack_webhook_url || null,
      email_to: data.email_to || null,
      enabled: data.enabled,
      updated_by: context.userId,
      updated_at: new Date().toISOString(),
    };
    const { data: out, error } = await context.supabase
      .from("marketplace_sync_alert_configs")
      .upsert(row, { onConflict: "platform,category" })
      .select()
      .single();
    if (error) throw new Error(error.message);

    await context.supabase.from("admin_sensitive_audit").insert({
      action: "marketplace_alert_config_upsert",
      actor_id: context.userId,
      route: "/admin/marketplace-alert-configs",
      target: `marketplace_sync_alert_configs:${out.id}`,
      details: `Config ${data.platform}/${data.category} threshold=${data.threshold_24h} severity=${data.min_severity} enabled=${data.enabled}`,
      payload: { ...row, id: out.id },
    });
    return out;
  });

export const deleteMarketplaceAlertConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await context.supabase
      .from("marketplace_sync_alert_configs")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    await context.supabase.from("admin_sensitive_audit").insert({
      action: "marketplace_alert_config_delete",
      actor_id: context.userId,
      route: "/admin/marketplace-alert-configs",
      target: `marketplace_sync_alert_configs:${data.id}`,
      details: "Removeu configuração de alerta",
      payload: { id: data.id },
    });
    return { ok: true };
  });
