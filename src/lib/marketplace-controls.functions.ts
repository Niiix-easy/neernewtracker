/**
 * Controles admin do auto-sync por marketplace:
 *  - Pausar/retomar auto-sync por conexão (persistido em marketplace_connections
 *    e auditado em admin_sensitive_audit). Suporta operação em lote.
 *  - Timeline cronológica de tentativas por integração com busca e filtros.
 *  - Configuração de thresholds e destinatários de alertas por (platform,
 *    category) em marketplace_sync_alert_configs.
 *  - Teste manual de envio de alerta (Slack/email) a partir de uma config.
 *  - Histórico detalhado de auditoria por integração (admin_sensitive_audit).
 *  - Janelas de manutenção por conexão (marketplace_maintenance_windows).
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
      .from("marketplace_connections_admin")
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
      .eq("id", conn.id as string);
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

// ----- Ações em lote ------------------------------------------------------

const BulkPauseInput = z.object({
  connectionIds: z.array(z.string().uuid()).min(1).max(100),
  paused: z.boolean(),
  reason: z.string().max(500).optional(),
});

export const bulkSetAutoSyncPaused = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => BulkPauseInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: conns, error: cErr } = await context.supabase
      .from("marketplace_connections_admin")
      .select("id, platform, account_label, auto_sync_paused")
      .in("id", data.connectionIds);
    if (cErr) throw new Error(cErr.message);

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
      .in("id", data.connectionIds);
    if (error) throw new Error(error.message);

    const rows = (conns ?? []).map((c: any) => ({
      action: data.paused ? "marketplace_autosync_pause_bulk" : "marketplace_autosync_resume_bulk",
      actor_id: context.userId,
      route: "/admin/marketplace-status",
      target: "marketplace_connections",
      details: `[Lote] ${data.paused ? "Pausou" : "Retomou"} — ${c.platform} / ${c.account_label}${data.reason ? ` (${data.reason})` : ""}`,
      payload: {
        connection_id: c.id,
        platform: c.platform,
        previous_paused: !!c.auto_sync_paused,
        new_paused: data.paused,
        reason: data.reason ?? null,
        bulk_size: data.connectionIds.length,
        at: new Date().toISOString(),
      },
    }));
    if (rows.length) await context.supabase.from("admin_sensitive_audit").insert(rows);
    return { ok: true, updated: (conns ?? []).length, paused: data.paused };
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
      .from("marketplace_connections_admin")
      .select("id, platform, account_label, status, last_sync_at, auto_sync_paused, auto_sync_paused_at, auto_sync_paused_reason")
      .eq("id", data.connectionId)
      .maybeSingle();
    if (cErr) throw new Error(cErr.message);
    if (!conn) throw new Error("connection_not_found");

    const since = new Date(Date.now() - data.sinceHours * 3600 * 1000).toISOString();
    let q = context.supabase
      .from("marketplace_sync_runs")
      .select("id, status, kind, attempt, max_attempts, started_at, finished_at, duration_ms, error_message, next_retry_at, parent_run_id, orders_new, orders_updated, products_new, products_updated")
      .eq("connection_id", conn.id as string)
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

    // Janelas de manutenção que se sobrepõem ao período — usadas para
    // marcar eventos suprimidos e para renderizar marcadores início/fim.
    const rangeStart = since;
    const rangeEnd = new Date().toISOString();
    const { data: winRows } = await context.supabase
      .from("marketplace_maintenance_windows")
      .select("id, starts_at, ends_at, reason, suppress_alerts, suppress_retries")
      .eq("connection_id", conn.id as string)
      .or(`and(starts_at.lte.${rangeEnd},ends_at.gte.${rangeStart})`);
    const windows = (winRows ?? []) as Array<{
      id: string;
      starts_at: string;
      ends_at: string;
      reason: string | null;
      suppress_alerts: boolean;
      suppress_retries: boolean;
    }>;

    // Anota eventos que caíram dentro de uma janela como suprimidos.
    const itemsWithMaint = items.map((it) => {
      const w = windows.find((w) => it.started_at >= w.starts_at && it.started_at <= w.ends_at);
      return { ...it, in_maintenance: !!w, maintenance_id: w?.id ?? null };
    });

    return {
      connection: conn,
      items: itemsWithMaint,
      maintenanceWindows: windows,
      generatedAt: new Date().toISOString(),
    };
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

// ----- Preview do payload de alerta (sem enviar) -------------------------

function buildAlertPreview(cfg: any, note?: string) {
  const stamp = new Date().toISOString();
  const subject = `[TESTE] Alerta ${cfg.platform}/${cfg.category}`;
  const body =
    `🧪 *Teste de alerta* — ${cfg.platform} / ${cfg.category}\n` +
    `Severidade mín.: ${cfg.min_severity} · Threshold 24h: ${cfg.threshold_24h}\n` +
    `Disparado por admin em ${stamp}${note ? `\nNota: ${note}` : ""}`;
  return { subject, body, stamp };
}

export const previewTestMarketplaceAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ configId: z.string().uuid(), note: z.string().max(300).optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: cfg, error } = await context.supabase
      .from("marketplace_sync_alert_configs")
      .select("*")
      .eq("id", data.configId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!cfg) throw new Error("config_not_found");
    const { subject, body, stamp } = buildAlertPreview(cfg, data.note);
    const targets: { channel: "slack" | "email"; target: string; payload: string }[] = [];
    if (cfg.slack_webhook_url) {
      const masked = (() => {
        try {
          const u = new URL(cfg.slack_webhook_url);
          return `${u.origin}${u.pathname.replace(/(services\/)T[^/]+\/B[^/]+\/.+/, "$1***/***/***")}`;
        } catch {
          return "[url inválida]";
        }
      })();
      targets.push({ channel: "slack", target: masked, payload: JSON.stringify({ text: body }, null, 2) });
    }
    if (cfg.email_to) {
      targets.push({
        channel: "email",
        target: cfg.email_to,
        payload: JSON.stringify(
          { subject, body, to: cfg.email_to, provider: cfg.platform, severity: cfg.min_severity },
          null,
          2,
        ),
      });
    }
    return {
      config: {
        id: cfg.id,
        platform: cfg.platform,
        category: cfg.category,
        min_severity: cfg.min_severity,
        threshold_24h: cfg.threshold_24h,
      },
      subject,
      body,
      stamp,
      targets,
    };
  });

// ----- Teste manual de envio de alerta -----------------------------------

export const sendTestMarketplaceAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ configId: z.string().uuid(), note: z.string().max(300).optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: cfg, error } = await context.supabase
      .from("marketplace_sync_alert_configs")
      .select("*")
      .eq("id", data.configId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!cfg) throw new Error("config_not_found");

    const results: { channel: "slack" | "email"; ok: boolean; message: string }[] = [];
    const { subject, body, stamp } = buildAlertPreview(cfg, data.note);


    if (cfg.slack_webhook_url) {
      try {
        const res = await fetch(cfg.slack_webhook_url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: body }),
        });
        results.push({
          channel: "slack",
          ok: res.ok,
          message: res.ok ? `HTTP ${res.status}` : `HTTP ${res.status} — ${(await res.text()).slice(0, 200)}`,
        });
      } catch (e) {
        results.push({ channel: "slack", ok: false, message: e instanceof Error ? e.message : String(e) });
      }
    }
    if (cfg.email_to) {
      const { error: mailErr } = await (context.supabase.from("webhook_notifications_sent") as any).insert({
        channel: "email",
        kind: "marketplace_alert_test",
        status: "queued",
        severity: cfg.min_severity,
        provider: cfg.platform,
        message: `${subject}\n\n${body}\n\nTo: ${cfg.email_to}`,
      });
      results.push({
        channel: "email",
        ok: !mailErr,
        message: mailErr ? mailErr.message : `Enfileirado para ${cfg.email_to}`,
      });
    }

    await context.supabase.from("admin_sensitive_audit").insert({
      action: "marketplace_alert_config_test",
      actor_id: context.userId,
      route: "/admin/marketplace-alert-configs",
      target: `marketplace_sync_alert_configs:${cfg.id}`,
      details: `Teste de alerta ${cfg.platform}/${cfg.category}`,
      payload: { config_id: cfg.id, results, note: data.note ?? null, at: stamp },
    });
    return { ok: results.every((r) => r.ok), results };
  });

// ----- Histórico detalhado de auditoria por integração -------------------

export const listMarketplaceIntegrationAuditHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        connectionId: z.string().uuid(),
        action: z.string().max(80).optional(),
        actions: z.array(z.string().max(80)).max(50).optional(),
        actorId: z.string().uuid().optional(),
        eventCategory: z
          .enum(["any", "pause", "alert", "maintenance"])
          .default("any"),
        search: z.string().max(200).optional(),
        sinceHours: z.number().int().min(1).max(24 * 365).default(24 * 30),
        page: z.number().int().min(1).max(1000).default(1),
        pageSize: z.number().int().min(1).max(200).default(50),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const since = new Date(Date.now() - data.sinceHours * 3600 * 1000).toISOString();
    const from = (data.page - 1) * data.pageSize;
    const to = from + data.pageSize - 1;

    // Mapa de categorias para lista de ações
    const CATEGORY_ACTIONS: Record<string, string[]> = {
      pause: ["marketplace_autosync_pause", "marketplace_autosync_resume", "marketplace_autosync_pause_bulk", "marketplace_autosync_resume_bulk"],
      alert: ["marketplace_alert_config_upsert", "marketplace_alert_config_delete", "marketplace_alert_config_test"],
      maintenance: ["marketplace_maintenance_create", "marketplace_maintenance_update", "marketplace_maintenance_delete"],
    };

    let q = context.supabase
      .from("admin_sensitive_audit")
      .select("id, action, actor_id, route, target, details, payload, created_at", { count: "exact" })
      .gte("created_at", since)
      .contains("payload", { connection_id: data.connectionId })
      .order("created_at", { ascending: false })
      .range(from, to);

    const actionsList: string[] = [];
    if (data.action) actionsList.push(data.action);
    if (data.actions?.length) actionsList.push(...data.actions);
    if (data.eventCategory !== "any") actionsList.push(...CATEGORY_ACTIONS[data.eventCategory]);
    const uniq = Array.from(new Set(actionsList));
    if (uniq.length === 1) q = q.eq("action", uniq[0]);
    else if (uniq.length > 1) q = q.in("action", uniq);

    if (data.actorId) q = q.eq("actor_id", data.actorId);
    if (data.search) q = q.ilike("details", `%${data.search}%`);
    const { data: items, error, count } = await q;
    if (error) throw new Error(error.message);

    // Lista de atores distintos para popular o filtro
    const { data: actorRows } = await context.supabase
      .from("admin_sensitive_audit")
      .select("actor_id")
      .gte("created_at", since)
      .contains("payload", { connection_id: data.connectionId })
      .limit(1000);
    const actors = Array.from(new Set((actorRows ?? []).map((r: any) => r.actor_id).filter(Boolean))) as string[];

    return {
      items: items ?? [],
      total: count ?? 0,
      page: data.page,
      pageSize: data.pageSize,
      actors,
      generatedAt: new Date().toISOString(),
    };
  });



// ----- Janelas de manutenção ---------------------------------------------

const MaintenanceWindowSchema = z.object({
  id: z.string().uuid().optional(),
  connectionId: z.string().uuid(),
  startsAt: z.string().min(1),
  endsAt: z.string().min(1),
  reason: z.string().max(500).optional(),
  suppressAlerts: z.boolean().default(true),
  suppressRetries: z.boolean().default(true),
});

export const listMaintenanceWindows = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ connectionId: z.string().uuid().optional(), activeOnly: z.boolean().default(false) })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = context.supabase
      .from("marketplace_maintenance_windows")
      .select("*, marketplace_connections(platform, account_label)")
      .order("starts_at", { ascending: false })
      .limit(500);
    if (data.connectionId) q = q.eq("connection_id", data.connectionId);
    if (data.activeOnly) {
      const now = new Date().toISOString();
      q = q.lte("starts_at", now).gte("ends_at", now);
    }
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const upsertMaintenanceWindow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => MaintenanceWindowSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const startsAt = new Date(data.startsAt);
    const endsAt = new Date(data.endsAt);
    if (isNaN(startsAt.getTime()) || isNaN(endsAt.getTime())) throw new Error("invalid_dates");
    if (endsAt <= startsAt) throw new Error("end_before_start");

    const row = {
      connection_id: data.connectionId,
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      reason: data.reason ?? null,
      suppress_alerts: data.suppressAlerts,
      suppress_retries: data.suppressRetries,
    };
    let out;
    if (data.id) {
      const { data: upd, error } = await context.supabase
        .from("marketplace_maintenance_windows")
        .update(row)
        .eq("id", data.id)
        .select()
        .single();
      if (error) throw new Error(error.message);
      out = upd;
    } else {
      const { data: ins, error } = await context.supabase
        .from("marketplace_maintenance_windows")
        .insert({ ...row, created_by: context.userId })
        .select()
        .single();
      if (error) throw new Error(error.message);
      out = ins;
    }

    await context.supabase.from("admin_sensitive_audit").insert({
      action: data.id ? "marketplace_maintenance_update" : "marketplace_maintenance_create",
      actor_id: context.userId,
      route: "/admin/marketplace-maintenance",
      target: `marketplace_maintenance_windows:${out.id}`,
      details: `Janela de manutenção ${data.id ? "atualizada" : "criada"} — ${startsAt.toISOString()} → ${endsAt.toISOString()}${data.reason ? ` (${data.reason})` : ""}`,
      payload: {
        connection_id: data.connectionId,
        window_id: out.id,
        starts_at: row.starts_at,
        ends_at: row.ends_at,
        suppress_alerts: row.suppress_alerts,
        suppress_retries: row.suppress_retries,
        reason: data.reason ?? null,
      },
    });
    return out;
  });

export const deleteMaintenanceWindow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: existing } = await context.supabase
      .from("marketplace_maintenance_windows")
      .select("connection_id, starts_at, ends_at")
      .eq("id", data.id)
      .maybeSingle();
    const { error } = await context.supabase
      .from("marketplace_maintenance_windows")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    await context.supabase.from("admin_sensitive_audit").insert({
      action: "marketplace_maintenance_delete",
      actor_id: context.userId,
      route: "/admin/marketplace-maintenance",
      target: `marketplace_maintenance_windows:${data.id}`,
      details: "Removeu janela de manutenção",
      payload: { window_id: data.id, connection_id: (existing as any)?.connection_id ?? null },
    });
    return { ok: true };
  });
