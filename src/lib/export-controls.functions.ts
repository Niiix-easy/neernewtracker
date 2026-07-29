/**
 * Controles de exportação assinada no Admin:
 * - cancelamento de um download em andamento (com registro na auditoria);
 * - consulta da auditoria de retomadas (`export_resume_audit`);
 * - configuração e histórico dos alertas automáticos de falha de export.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin, isAdmin } from "@/lib/admin-check";

type Ctx = { supabase: any; userId: string; claims?: { email?: string } };

/**
 * Solicita o cancelamento de um download assinado em andamento.
 *
 * O streaming verifica a flag a cada página e encerra o arquivo; aqui o
 * checkpoint é marcado como `canceled` e a auditoria recebe uma linha
 * `status = 'canceled'` com o motivo e o ator.
 */
export const cancelSignedExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        checkpointId: z.string().uuid(),
        reason: z.string().max(300).default("Cancelado pelo administrador"),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    const admin = await isAdmin(ctx.supabase, ctx.userId);

    const { data: cp, error: readErr } = await ctx.supabase
      .from("export_checkpoints")
      .select("id, user_id, export_key, jti, format, correlation_ids, rows_emitted, bytes_emitted, status")
      .eq("id", data.checkpointId)
      .maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!cp) throw new Error("Checkpoint não encontrado.");
    if (!admin && cp.user_id !== ctx.userId) throw new Error("forbidden");
    if (cp.status === "completed") throw new Error("Este export já foi concluído.");

    const now = new Date().toISOString();
    const { error: updErr } = await ctx.supabase
      .from("export_checkpoints")
      .update({
        cancel_requested: true,
        cancel_reason: data.reason,
        canceled_at: now,
        canceled_by: ctx.userId,
        status: "canceled",
      })
      .eq("id", cp.id);
    if (updErr) throw new Error(updErr.message);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("trail_export_downloads").insert({
      actor_user_id: ctx.userId,
      actor_email: ctx.claims?.email ?? null,
      correlation_id:
        (cp.correlation_ids ?? []).length === 1
          ? cp.correlation_ids[0]
          : `batch:${(cp.correlation_ids ?? []).length}`,
      status: "canceled",
      format: cp.format ?? "csv",
      include_archive: false,
      rows_returned: cp.rows_emitted ?? 0,
      bytes: 0,
      truncated: true,
      filters: {
        canceled: true,
        reason: data.reason,
        exportKey: cp.export_key,
        jti: cp.jti,
        checkpointId: cp.id,
        ownerUserId: cp.user_id,
        canceledBy: ctx.userId,
        rowsAtCancel: cp.rows_emitted ?? 0,
        bytesAtCancel: cp.bytes_emitted ?? 0,
      },
    });

    return { ok: true, checkpointId: cp.id, canceledAt: now, reason: data.reason };
  });

/** Auditoria específica das retomadas de export. */
export const listExportResumeAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        exportKey: z.string().max(200).nullable().default(null),
        limit: z.number().int().min(1).max(200).default(50),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    let q = ctx.supabase
      .from("export_resume_audit")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.exportKey) q = q.eq("export_key", data.exportKey);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

const ThresholdSchema = z.object({
  truncated_pct: z.number().min(0).max(100),
  rate_limited_pct: z.number().min(0).max(100),
  streaming_failures: z.number().int().min(1).max(1000),
  window_minutes: z.number().int().min(5).max(1440),
  min_volume: z.number().int().min(1).max(1000),
  cooldown_minutes: z.number().int().min(0).max(1440),
  enabled: z.boolean(),
});

export const getExportAlertThresholds = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const { data, error } = await ctx.supabase
      .from("export_alert_thresholds")
      .select("*")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  });

export const updateExportAlertThresholds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ThresholdSchema.extend({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const { id, ...patch } = data;
    const { error } = await ctx.supabase.from("export_alert_thresholds").update(patch).eq("id", id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Histórico dos alertas automáticos disparados. */
export const listExportFailureAlerts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        metric: z.string().max(60).nullable().default(null),
        profile: z.string().max(20).nullable().default(null),
        channel: z.string().max(40).nullable().default(null),
        limit: z.number().int().min(1).max(200).default(50),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    let q = ctx.supabase
      .from("export_failure_alerts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.metric) q = q.eq("metric", data.metric);
    if (data.profile) q = q.eq("profile", data.profile);
    if (data.channel) q = q.eq("channel", data.channel);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const acknowledgeExportFailureAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const { error } = await ctx.supabase
      .from("export_failure_alerts")
      .update({ acknowledged_at: new Date().toISOString(), acknowledged_by: ctx.userId })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Roda a varredura sob demanda (o cron roda periodicamente). */
export const runExportAlertScan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { runExportFailureAlertScan } = await import("@/lib/export-failure-alerts.server");
    const base = process.env.PUBLIC_BASE_URL ?? "https://nertracker.lovable.app";
    const res = await runExportFailureAlertScan(supabaseAdmin as never, base);
    return { evaluated: res.evaluated, alerts: res.alerts.length };
  });
