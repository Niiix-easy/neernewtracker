/**
 * MÓDULO INDEPENDENTE — Server functions da trilha de auditoria dos alertas de
 * retenção. Somente admin lê e registra (RLS reforça no banco).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { RETENTION_AUDIT_ACTIONS, type RetentionAuditRow } from "@/lib/retention-alert-audit";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,actor_id,actor_email,action,correlation_id,channel,target_ids,details,created_at";

const RecordSchema = z.object({
  action: z.enum(RETENTION_AUDIT_ACTIONS),
  correlationId: z.string().max(160).nullable().optional(),
  channel: z.string().max(40).nullable().optional(),
  targetIds: z.array(z.string().max(120)).max(200).default([]),
  details: z.string().max(600).nullable().optional(),
  payload: z.record(z.string(), z.any()).default({}),
});

export const recordRetentionAlertAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => RecordSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const email = (context.claims as { email?: string } | null)?.email ?? null;
    const { error } = await (context.supabase as any).from("retention_alert_audit").insert({
      actor_id: context.userId,
      actor_email: email,
      action: data.action,
      correlation_id: data.correlationId ?? null,
      channel: data.channel ?? null,
      target_ids: data.targetIds,
      details: data.details ?? null,
      payload: data.payload as any,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true, error: null as string | null };
  });

const ListSchema = z.object({
  action: z.enum(RETENTION_AUDIT_ACTIONS).optional(),
  correlationId: z.string().max(160).optional(),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  limit: z.number().int().min(1).max(1000).default(300),
});

export const listRetentionAlertAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ListSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = (context.supabase as any)
      .from("retention_alert_audit")
      .select(COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.action) q = q.eq("action", data.action);
    if (data.correlationId) q = q.ilike("correlation_id", `%${data.correlationId}%`);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    const { data: rows, error } = await q;
    if (error) return { rows: [] as RetentionAuditRow[], error: error.message };
    return { rows: (rows ?? []) as RetentionAuditRow[], error: null as string | null };
  });
