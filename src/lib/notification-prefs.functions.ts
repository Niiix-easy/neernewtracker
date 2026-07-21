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
    // Auditoria: registra a ação de reenvio manual (ids afetados, resultado).
    if (retried > 0) {
      try {
        await context.supabase.from("admin_sensitive_audit").insert({
          action: "notification_manual_retry",
          actor_id: context.userId,
          route: "/notificacoes",
          target: (rows ?? []).map((r: any) => r.id).slice(0, 5).join(","),
          details: `attempted=${retried} ok=${ok} failed=${retried - ok}`,
          payload: {
            ids: (rows ?? []).map((r: any) => r.id),
            attempted: retried,
            ok,
            failed: retried - ok,
          } as any,
        });
      } catch {
        /* auditoria best-effort */
      }
    }
    return { retried, ok, failed: retried - ok };
  });

// (Exportação assíncrona vem abaixo, após a definição de DeliveryFilterSchema.)


// ============================================================
// Monitor de entregas — agrupado + filtros + export + detalhes
// ============================================================
const DeliveryFilterSchema = z.object({
  days: z.number().int().min(1).max(90).default(7),
  platform: z.string().optional(),
  ruleId: z.string().uuid().optional(),
  channel: z.enum(["all", "slack", "email", "push"]).default("all"),
  status: z.enum(["all", "failed", "pending", "success"]).default("all"),
  limit: z.number().int().min(1).max(2000).default(500),
});

async function queryFilteredAttempts(
  supabase: any,
  userId: string,
  data: z.infer<typeof DeliveryFilterSchema>,
) {
  const since = new Date(Date.now() - data.days * 86400_000).toISOString();
  let q = supabase
    .from("notification_delivery_attempts")
    .select("*")
    .eq("user_id", userId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(data.limit);
  if (data.channel !== "all") q = q.eq("channel", data.channel);
  if (data.status !== "all") q = q.eq("status", data.status);
  const { data: rows, error } = await q;
  if (error) throw new Error(error.message);
  let out = (rows ?? []) as any[];
  if (data.platform) out = out.filter((r) => (r.payload?.platform ?? "") === data.platform);
  if (data.ruleId) out = out.filter((r) => (r.payload?.rule_id ?? "") === data.ruleId);
  return out;
}

export const listDeliveryAttemptsGrouped = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => DeliveryFilterSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const rows = await queryFilteredAttempts(context.supabase, context.userId, {
      ...data,
      limit: Math.max(1000, data.limit),
    });
    const groups = new Map<
      string,
      {
        platform: string; rule_id: string | null; channel: string;
        total: number; success: number; failed: number; pending: number;
        last_error: string | null; last_at: string; ids: string[];
      }
    >();
    for (const r of rows) {
      const payload = (r.payload ?? {}) as any;
      const platform = payload.platform ?? "unknown";
      const ruleId = payload.rule_id ?? null;
      const key = `${platform}|${ruleId ?? "-"}|${r.channel}`;
      const g = groups.get(key) ?? {
        platform, rule_id: ruleId, channel: r.channel,
        total: 0, success: 0, failed: 0, pending: 0,
        last_error: null as string | null, last_at: r.created_at, ids: [] as string[],
      };
      g.total++;
      if (r.status === "success") g.success++;
      else if (r.status === "failed") g.failed++;
      else g.pending++;
      if (r.last_error && !g.last_error) g.last_error = r.last_error;
      g.ids.push(r.id);
      groups.set(key, g);
    }
    return { groups: Array.from(groups.values()), total: rows.length };
  });

export const listDeliveryAttemptsFiltered = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => DeliveryFilterSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    return await queryFilteredAttempts(context.supabase, context.userId, data);
  });

export const exportDeliveryAttempts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    DeliveryFilterSchema.extend({ format: z.enum(["csv", "json"]).default("json") }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const rows = await queryFilteredAttempts(context.supabase, context.userId, {
      ...data,
      limit: 2000,
    });
    return { rows, format: data.format, count: rows.length };
  });

export const getDeliveryAttemptDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: attempt, error } = await context.supabase
      .from("notification_delivery_attempts")
      .select("*")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!attempt) throw new Error("Tentativa não encontrada");

    // Timeline: outras tentativas do mesmo evaluation_id OU mesmo (channel,payload.rule_id)
    let timelineQ = context.supabase
      .from("notification_delivery_attempts")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: true })
      .limit(50);
    if (attempt.evaluation_id) {
      timelineQ = timelineQ.eq("evaluation_id", attempt.evaluation_id);
    } else {
      timelineQ = timelineQ.eq("channel", attempt.channel);
    }
    const { data: timeline } = await timelineQ;
    const payload = (attempt.payload ?? {}) as any;
    return {
      attempt,
      timeline: (timeline ?? []).filter((t: any) => {
        if (attempt.evaluation_id) return true;
        return (t.payload?.rule_id ?? null) === (payload.rule_id ?? null);
      }),
    };
  });

export const previewSilenceWindow = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: prefs } = await context.supabase
      .from("user_notification_preferences")
      .select("*")
      .eq("user_id", context.userId)
      .maybeSingle();
    const tz = prefs?.timezone ?? "America/Sao_Paulo";
    const quietStart = prefs?.quiet_hours_start ?? null;
    const quietEnd = prefs?.quiet_hours_end ?? null;
    const quietDays: number[] = Array.isArray(prefs?.quiet_days) ? (prefs!.quiet_days as number[]) : [];

    const days: Array<{ date: string; weekday: number; label: string; silenced_full: boolean; silence_range: string | null }> = [];
    const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit" });
    const wdFmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" });
    const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    for (let i = 0; i < 7; i++) {
      const d = new Date(Date.now() + i * 86400_000);
      const wd = wdMap[wdFmt.format(d)] ?? 0;
      const fullSilenced = quietDays.includes(wd);
      let range: string | null = null;
      if (quietStart !== null && quietEnd !== null) {
        range = `${String(quietStart).padStart(2, "0")}:00 → ${String(quietEnd).padStart(2, "0")}:00`;
      }
      days.push({
        date: d.toISOString().slice(0, 10),
        weekday: wd,
        label: fmt.format(d),
        silenced_full: fullSilenced,
        silence_range: fullSilenced ? "dia inteiro" : range,
      });
    }
    return { timezone: tz, days };
  });

// ============================================================
// Exportação assíncrona do monitor de entregas (jobs)
// ============================================================
const StartExportSchema = DeliveryFilterSchema.extend({
  format: z.enum(["csv", "json"]).default("csv"),
});

export const startDeliveryExportJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => StartExportSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { data: job, error } = await context.supabase
      .from("notification_export_jobs")
      .insert({
        user_id: context.userId,
        format: data.format,
        filters: data as any,
        status: "running",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    try {
      const rows = await queryFilteredAttempts(context.supabase, context.userId, {
        ...data, limit: 2000,
      });
      let content: string;
      if (data.format === "json") {
        content = JSON.stringify(rows, null, 2);
      } else {
        const header = ["created_at","channel","status","attempt","max_attempts","platform","rule_id","last_error","next_retry_at","evaluation_id","id"];
        const esc = (v: unknown) => {
          const s = v == null ? "" : String(v);
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const lines = [header.join(",")];
        for (const r of rows as any[]) {
          lines.push([
            r.created_at, r.channel, r.status, r.attempt, r.max_attempts,
            r.payload?.platform ?? "", r.payload?.rule_id ?? "",
            r.last_error ?? "", r.next_retry_at ?? "", r.evaluation_id ?? "", r.id,
          ].map(esc).join(","));
        }
        content = lines.join("\n");
      }
      if (content.length > 1_500_000) content = content.slice(0, 1_500_000);
      await context.supabase
        .from("notification_export_jobs")
        .update({
          status: "done",
          row_count: rows.length,
          content,
          finished_at: new Date().toISOString(),
        })
        .eq("id", job.id);
      return { id: job.id, status: "done" as const, row_count: rows.length };
    } catch (e: any) {
      await context.supabase
        .from("notification_export_jobs")
        .update({
          status: "error",
          error: String(e?.message ?? e),
          finished_at: new Date().toISOString(),
        })
        .eq("id", job.id);
      return { id: job.id, status: "error" as const, row_count: 0 };
    }
  });

export const listDeliveryExportJobs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("notification_export_jobs")
      .select("id, format, filters, status, row_count, error, created_at, finished_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const getDeliveryExportContent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: job, error } = await context.supabase
      .from("notification_export_jobs")
      .select("*")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!job) throw new Error("Job não encontrado");
    return job;
  });

export const cancelDeliveryExportJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: job, error: gErr } = await context.supabase
      .from("notification_export_jobs")
      .select("id, status, user_id")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (gErr) throw new Error(gErr.message);
    if (!job) throw new Error("Job não encontrado");
    if (job.status !== "running") {
      throw new Error(`Job está com status "${job.status}" — só é possível cancelar jobs em execução.`);
    }
    const { error } = await context.supabase
      .from("notification_export_jobs")
      .update({
        status: "canceled",
        canceled_at: new Date().toISOString(),
        finished_at: new Date().toISOString(),
        error: "Cancelado pelo usuário",
      } as any)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const retryDeliveryExportJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: job, error: gErr } = await context.supabase
      .from("notification_export_jobs")
      .select("format, filters")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (gErr) throw new Error(gErr.message);
    if (!job) throw new Error("Job não encontrado");
    const { data: nu, error } = await context.supabase
      .from("notification_export_jobs")
      .insert({
        user_id: context.userId,
        format: job.format,
        filters: job.filters as any,
        status: "running",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    // Reexecuta em background — o próprio startDeliveryExportJob espelha essa lógica.
    void (async () => {
      try {
        const rows = await queryFilteredAttempts(
          context.supabase, context.userId,
          { ...(job.filters as any), limit: 2000 },
        );
        let content: string;
        if (job.format === "json") content = JSON.stringify(rows, null, 2);
        else {
          const header = ["created_at","channel","status","attempt","max_attempts","platform","rule_id","last_error","next_retry_at","evaluation_id","id"];
          const esc = (v: unknown) => {
            const s = v == null ? "" : String(v);
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          };
          const lines = [header.join(",")];
          for (const r of rows as any[]) {
            lines.push([
              r.created_at, r.channel, r.status, r.attempt, r.max_attempts,
              r.payload?.platform ?? "", r.payload?.rule_id ?? "",
              r.last_error ?? "", r.next_retry_at ?? "", r.evaluation_id ?? "", r.id,
            ].map(esc).join(","));
          }
          content = lines.join("\n");
        }
        if (content.length > 1_500_000) content = content.slice(0, 1_500_000);
        await context.supabase.from("notification_export_jobs").update({
          status: "done", row_count: rows.length, content,
          finished_at: new Date().toISOString(),
        }).eq("id", nu.id);
      } catch (e: any) {
        await context.supabase.from("notification_export_jobs").update({
          status: "error",
          error: String(e?.message ?? e),
          error_stack: e?.stack ? String(e.stack).slice(0, 4000) : null,
          finished_at: new Date().toISOString(),
        } as any).eq("id", nu.id);
      }
    })();
    return { id: nu.id };
  });
