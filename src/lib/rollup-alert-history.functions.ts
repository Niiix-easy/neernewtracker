/**
 * MÓDULO INDEPENDENTE — Histórico de alertas do rollup (server functions).
 * Listagem com filtros e reconhecimento de alerta. Admin-only.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import type { RollupAlertHistoryRow } from "@/lib/rollup-alert-history";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,kind,detail,last_success_at,delay_hours,requeued,requeue_result,resolved_at,acknowledged_at,acknowledged_by,ack_note,scope_source,scope_campaign,retry_count,notified_at,created_at";

export const listRollupAlertHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        from: z.string().optional(),
        to: z.string().optional(),
        limit: z.number().int().min(1).max(500).default(200),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: RollupAlertHistoryRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    let q = (context.supabase as any)
      .from("campaign_rollup_alerts")
      .select(COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.from) q = q.gte("created_at", `${data.from}T00:00:00Z`);
    if (data.to) q = q.lte("created_at", `${data.to}T23:59:59Z`);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as RollupAlertHistoryRow[], error: null };
  });

export const acknowledgeRollupAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ alertId: z.string().uuid(), note: z.string().max(500).optional() }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const { error } = await (context.supabase as any)
      .from("campaign_rollup_alerts")
      .update({
        acknowledged_at: new Date().toISOString(),
        acknowledged_by: context.userId,
        ack_note: data.note ?? null,
      })
      .eq("id", data.alertId);
    return { ok: !error, error: error?.message ?? null };
  });

export const unacknowledgeRollupAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ alertId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const { error } = await (context.supabase as any)
      .from("campaign_rollup_alerts")
      .update({ acknowledged_at: null, acknowledged_by: null, ack_note: null })
      .eq("id", data.alertId);
    return { ok: !error, error: error?.message ?? null };
  });
