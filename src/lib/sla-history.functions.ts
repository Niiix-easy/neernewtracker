/**
 * MÓDULO INDEPENDENTE — Server functions do histórico de ack/resolução de SLA.
 * Somente leitura sobre `rollup_sla_alerts`; exige permissão de Admin.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertPermission } from "@/lib/admin-check";
import { z } from "zod";
import type { SlaAlertRow } from "@/lib/sla-alerts";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,profile_id,profile_name,rollup_kind,trigger,condition,severity,observed_delay_hours,observed_failure_rate_pct,threshold_delay_hours,threshold_failure_rate_pct,window_days,scope_source,scope_campaign,acknowledged,acknowledged_at,acknowledged_by,ack_note,resolved,resolved_at,resolved_by,resolution_note,created_at";

export const listSlaAlertHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().int().min(1).max(1000).default(500) }).parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: SlaAlertRow[]; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "admin.view");
    const { data: rows, error } = await (context.supabase as any)
      .from("rollup_sla_alerts")
      .select(COLUMNS)
      .or("acknowledged.eq.true,resolved.eq.true")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as SlaAlertRow[], error: null };
  });
