/**
 * MÓDULO INDEPENDENTE — reconciliação (server function admin-only).
 * Compara eventos normalizados x agregados por dia e origem.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import type { ReconRow } from "@/lib/campaign-reconciliation";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const runCampaignReconciliation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ days: z.number().int().min(1).max(180).default(14) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ rows: ReconRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const { data: rows, error } = await (context.supabase as any).rpc("campaign_reconciliation", {
      _days: data.days,
    });
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as ReconRow[], error: null };
  });
