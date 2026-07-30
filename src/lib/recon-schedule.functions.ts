/**
 * MÓDULO INDEPENDENTE — Reconciliação diária agendada (server functions).
 * Histórico das execuções, execução manual e ação rápida de correção.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import type { ReconRow } from "@/lib/campaign-reconciliation";
import { buildReconRunStats, type ReconRunRow } from "@/lib/recon-schedule";

/* eslint-disable @typescript-eslint/no-explicit-any */

const RUN_COLUMNS =
  "id,source,status,days,rows_total,ok_count,warn_count,critical_count,worst_drift_pct,summary,error,started_at,finished_at,created_at";

export const listReconRuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ limit: z.number().int().min(1).max(100).default(20) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ runs: ReconRunRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const { data: runs, error } = await (context.supabase as any)
      .from("campaign_reconciliation_runs")
      .select(RUN_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) return { runs: [], error: error.message };
    return { runs: (runs ?? []) as ReconRunRow[], error: null };
  });

/** Executa a reconciliação agora e grava o resumo no histórico. */
export const runReconNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ days: z.number().int().min(1).max(180).default(14) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ run: ReconRunRow | null; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const supabase = context.supabase as any;
    const startedAt = new Date().toISOString();

    const { data: rows, error } = await supabase.rpc("campaign_reconciliation", { _days: data.days });
    const stats = buildReconRunStats((rows ?? []) as ReconRow[]);

    const { data: run, error: insErr } = await supabase
      .from("campaign_reconciliation_runs")
      .insert({
        source: "manual",
        status: error ? "error" : "success",
        days: data.days,
        rows_total: stats.rows_total,
        ok_count: stats.ok_count,
        warn_count: stats.warn_count,
        critical_count: stats.critical_count,
        worst_drift_pct: stats.worst_drift_pct,
        summary: { divergent: stats.divergent },
        error: error?.message ?? null,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
      })
      .select(RUN_COLUMNS)
      .single();

    return {
      run: (run ?? null) as ReconRunRow | null,
      error: error?.message ?? insErr?.message ?? null,
    };
  });

/** Ação rápida: recalcula a janela necessária para corrigir os divergentes. */
export const fixReconDrift = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ days: z.number().int().min(1).max(180) }).parse(d))
  .handler(async ({ data, context }): Promise<{ rowsUpserted: number; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const supabase = context.supabase as any;
    const startedAt = new Date().toISOString();
    const { data: res, error } = await supabase.rpc("rollup_campaign_metrics", { _days: data.days });
    const first = Array.isArray(res) ? res[0] : res;
    const rows = Number(first?.rows_upserted ?? 0);
    await supabase.from("campaign_rollup_runs").insert({
      source: "recon_fix",
      actor_user_id: context.userId,
      window_days: data.days,
      rows_upserted: error ? 0 : rows,
      status: error ? "error" : "success",
      error: error?.message ?? null,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
    });
    return { rowsUpserted: error ? 0 : rows, error: error?.message ?? null };
  });
