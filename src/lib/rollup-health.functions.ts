/**
 * MÓDULO INDEPENDENTE — Rollup Health (server functions admin-only).
 *
 * Isolado do restante do Campaign Intelligence: uma falha aqui não impede
 * listar métricas, exportar ou reconciliar — apenas o card/tela de saúde.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import {
  DEFAULT_ROLLUP_HEALTH_SETTINGS,
  evaluateRollupHealth,
  type RollupHealth,
  type RollupHealthSettings,
  type RollupRunLike,
} from "@/lib/rollup-health";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type RollupAlertRow = {
  id: string;
  kind: string;
  detail: string | null;
  last_success_at: string | null;
  delay_hours: number | null;
  requeued: boolean;
  requeue_result: string | null;
  resolved_at: string | null;
  created_at: string;
};

const ALERT_COLUMNS =
  "id,kind,detail,last_success_at,delay_hours,requeued,requeue_result,resolved_at,created_at";

async function loadSettings(supabase: any): Promise<RollupHealthSettings> {
  const { data } = await supabase
    .from("campaign_rollup_alert_settings")
    .select("max_delay_hours,auto_requeue,requeue_window_days")
    .limit(1)
    .maybeSingle();
  return (data as RollupHealthSettings | null) ?? DEFAULT_ROLLUP_HEALTH_SETTINGS;
}

async function loadRuns(supabase: any, limit = 30): Promise<RollupRunLike[]> {
  const { data } = await supabase
    .from("campaign_rollup_runs")
    .select("id,source,status,error,rows_upserted,window_days,started_at,finished_at")
    .order("started_at", { ascending: false })
    .limit(limit);
  return (data ?? []) as RollupRunLike[];
}

export const getRollupHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<{
      health: RollupHealth;
      settings: RollupHealthSettings;
      alerts: RollupAlertRow[];
      error: string | null;
    }> => {
      await assertAdmin(context.supabase as any, context.userId);
      const supabase = context.supabase as any;
      try {
        const [settings, runs] = await Promise.all([loadSettings(supabase), loadRuns(supabase)]);
        const health = evaluateRollupHealth(runs, settings);

        // Abre alerta (idempotente por status atual não resolvido).
        if (health.status === "failure" || health.status === "delay") {
          const { data: open } = await supabase
            .from("campaign_rollup_alerts")
            .select("id")
            .is("resolved_at", null)
            .eq("kind", health.status)
            .limit(1);
          if (!open || open.length === 0) {
            await supabase.from("campaign_rollup_alerts").insert({
              kind: health.status,
              detail: health.detail,
              run_id: health.lastRun?.id ?? null,
              last_success_at: health.lastSuccessAt,
              delay_hours: health.delayHours,
            });
          }
        } else if (health.status === "ok") {
          await supabase
            .from("campaign_rollup_alerts")
            .update({ resolved_at: new Date().toISOString() })
            .is("resolved_at", null);
        }

        const { data: alerts } = await supabase
          .from("campaign_rollup_alerts")
          .select(ALERT_COLUMNS)
          .order("created_at", { ascending: false })
          .limit(30);

        return { health, settings, alerts: (alerts ?? []) as RollupAlertRow[], error: null };
      } catch (e) {
        return {
          health: evaluateRollupHealth([]),
          settings: DEFAULT_ROLLUP_HEALTH_SETTINGS,
          alerts: [],
          error: e instanceof Error ? e.message : "erro desconhecido",
        };
      }
    },
  );

export const saveRollupHealthSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        max_delay_hours: z.number().int().min(1).max(240),
        auto_requeue: z.boolean(),
        requeue_window_days: z.number().int().min(1).max(180),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const supabase = context.supabase as any;
    const { data: existing } = await supabase
      .from("campaign_rollup_alert_settings")
      .select("id")
      .limit(1)
      .maybeSingle();
    const patch = { ...data, updated_at: new Date().toISOString(), updated_by: context.userId };
    const { error } = existing
      ? await supabase.from("campaign_rollup_alert_settings").update(patch).eq("id", existing.id)
      : await supabase.from("campaign_rollup_alert_settings").insert(patch);
    return { ok: !error, error: error?.message ?? null };
  });

/** Reenfileira o rollup (manual ou automático a partir do alerta aberto). */
export const requeueRollup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ alertId: z.string().uuid().optional(), days: z.number().int().min(1).max(180).optional() }).parse(d ?? {}),
  )
  .handler(
    async ({ data, context }): Promise<{ rowsUpserted: number; error: string | null }> => {
      await assertAdmin(context.supabase as any, context.userId);
      const supabase = context.supabase as any;
      const settings = await loadSettings(supabase);
      const days = data.days ?? settings.requeue_window_days;
      const startedAt = new Date().toISOString();

      const { data: res, error } = await supabase.rpc("rollup_campaign_metrics", { _days: days });
      const first = Array.isArray(res) ? res[0] : res;
      const rowsUpserted = Number(first?.rows_upserted ?? 0);

      await supabase.from("campaign_rollup_runs").insert({
        source: "requeue",
        actor_user_id: context.userId,
        actor_email: (context as any).claims?.email ?? null,
        window_days: days,
        rows_upserted: error ? 0 : rowsUpserted,
        status: error ? "error" : "success",
        error: error?.message ?? null,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
      });

      if (data.alertId) {
        await supabase
          .from("campaign_rollup_alerts")
          .update({
            requeued: true,
            requeue_result: error ? `erro: ${error.message}` : `ok: ${rowsUpserted} linha(s)`,
            resolved_at: error ? null : new Date().toISOString(),
          })
          .eq("id", data.alertId);
      }

      return { rowsUpserted: error ? 0 : rowsUpserted, error: error?.message ?? null };
    },
  );
