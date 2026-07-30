/**
 * MÓDULO INDEPENDENTE — server functions dos limites de alerta por perfil/canal.
 * Todas as operações validam admin no servidor (`has_role`).
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import {
  TestAlertSchema,
  ThresholdProfileSchema,
  type ThresholdProfileRow,
} from "@/lib/alert-threshold-profiles";
import { runThresholdAlertTest } from "@/lib/alert-threshold-profiles.server";

type Ctx = { supabase: any; userId: string };

export const listAlertThresholdProfiles = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const { data, error } = await ctx.supabase
      .from("alert_threshold_profiles")
      .select("*")
      .order("profile", { ascending: true })
      .order("channel", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as ThresholdProfileRow[];
  });

export const upsertAlertThresholdProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ThresholdProfileSchema.parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const { id, ...patch } = data;
    const { error } = await ctx.supabase
      .from("alert_threshold_profiles")
      .upsert(
        { ...(id ? { id } : {}), ...patch, updated_by: ctx.userId },
        { onConflict: "profile,channel" },
      );
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Teste imediato do alerta — admin-only, entrega pelos canais reais. */
export const testAlertThresholdProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => TestAlertSchema.parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { dispatchQueueAlert } = await import("@/lib/queue-alert-dispatch.server");

    return runThresholdAlertTest(ctx.supabase, ctx.userId, data, {
      loadRow: async (input) => {
        const { data: row, error } = await ctx.supabase
          .from("alert_threshold_profiles")
          .select("*")
          .eq("profile", input.profile)
          .eq("channel", input.channel)
          .maybeSingle();
        if (error) throw new Error(error.message);
        return (row as ThresholdProfileRow) ?? null;
      },
      dispatch: async (payload) =>
        dispatchQueueAlert(supabaseAdmin as never, {
          metric: payload.metric,
          severity: payload.severity,
          subject: payload.subject,
          body: payload.body,
          correlationId: payload.correlationId,
          deepLink: `/admin/alert-thresholds?profile=${data.profile}&channel=${data.channel}`,

          baseUrl: process.env.PUBLIC_BASE_URL ?? "https://nertracker.lovable.app",
        }),
    });
  });
