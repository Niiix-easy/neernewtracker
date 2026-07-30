/**
 * MÓDULO INDEPENDENTE — Server functions do simulador de SLA.
 * Somente leitura: busca perfis e execuções e devolve a simulação.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertPermission } from "@/lib/admin-check";
import { z } from "zod";
import type { SlaRunLike } from "@/lib/rollup-sla";
import type { SlaProfile } from "@/lib/sla-profiles";
import { simulateProfiles, validateWindow, type SimulationResult } from "@/lib/sla-simulator";

/* eslint-disable @typescript-eslint/no-explicit-any */

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use o formato AAAA-MM-DD.");

export const simulateSlaAlerts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        from: DateStr,
        to: DateStr,
        profileId: z.string().uuid().nullable().default(null),
        includeInactive: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ result: SimulationResult | null; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "sla.simulate");

    const window = { from: data.from, to: data.to };
    const invalid = validateWindow(window);
    if (invalid) return { result: null, error: invalid };

    const sb = context.supabase as any;
    let pq = sb.from("rollup_sla_profiles").select("*");
    if (data.profileId) pq = pq.eq("id", data.profileId);
    if (!data.includeInactive) pq = pq.eq("active", true);
    const { data: profiles, error: pErr } = await pq;
    if (pErr) return { result: null, error: pErr.message };

    const { data: runs, error: rErr } = await sb
      .from("campaign_rollup_runs")
      .select("id,source,status,error,rows_upserted,window_days,started_at,finished_at")
      .gte("started_at", `${data.from}T00:00:00.000Z`)
      .lte("started_at", `${data.to}T23:59:59.999Z`)
      .order("started_at", { ascending: false })
      .limit(2000);
    if (rErr) return { result: null, error: rErr.message };

    const result = simulateProfiles(
      (profiles ?? []) as SlaProfile[],
      (runs ?? []) as SlaRunLike[],
      window,
    );
    return { result, error: null };
  });
