/**
 * MÓDULO INDEPENDENTE — SLA do rollup (server functions admin-only).
 * Lê apenas `campaign_rollup_runs`; isolado dos demais painéis.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import {
  DEFAULT_SLA_SETTINGS,
  buildSlaDays,
  summarizeSla,
  type SlaDay,
  type SlaRunLike,
  type SlaSummary,
} from "@/lib/rollup-sla";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const getRollupSla = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        days: z.number().int().min(1).max(90).default(14),
        targetHourUtc: z.number().int().min(0).max(23).default(DEFAULT_SLA_SETTINGS.targetHourUtc),
        maxDelayHours: z.number().min(0.5).max(48).default(DEFAULT_SLA_SETTINGS.maxDelayHours),
        maxFailureRatePct: z.number().min(0).max(100).default(DEFAULT_SLA_SETTINGS.maxFailureRatePct),
      })
      .parse(d ?? {}),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{ summary: SlaSummary | null; days: SlaDay[]; runs: SlaRunLike[]; error: string | null }> => {
      await assertAdmin(context.supabase as any, context.userId);
      const since = new Date(Date.now() - data.days * 86_400_000).toISOString();
      const { data: runs, error } = await (context.supabase as any)
        .from("campaign_rollup_runs")
        .select("id,source,status,error,rows_upserted,window_days,started_at,finished_at")
        .gte("started_at", since)
        .order("started_at", { ascending: false })
        .limit(500);

      if (error) return { summary: null, days: [], runs: [], error: error.message };

      const settings = {
        targetHourUtc: data.targetHourUtc,
        maxDelayHours: data.maxDelayHours,
        maxFailureRatePct: data.maxFailureRatePct,
      };
      const list = (runs ?? []) as SlaRunLike[];
      const slaDays = buildSlaDays(list, settings);
      return { summary: summarizeSla(slaDays, list, settings), days: slaDays, runs: list, error: null };
    },
  );
