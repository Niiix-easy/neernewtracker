/**
 * MÓDULO INDEPENDENTE — Retentativas automáticas com backoff (server functions).
 *
 * Cobre dois tipos de job: reenfileiramento do rollup (`rollup_requeue`) e
 * jobs de exportação assíncrona (`campaign_export_job`). Cada tentativa é
 * registrada em `rollup_retry_attempts`, servindo de histórico de saúde.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import {
  DEFAULT_RETRY_POLICY,
  decideRollupRetry,
  type RetryAttemptLike,
  type RetryPolicy,
} from "@/lib/rollup-retry";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type RetryAttemptRow = {
  id: string;
  job_kind: string;
  job_ref: string | null;
  alert_id: string | null;
  attempt_no: number;
  status: string;
  outcome: string | null;
  error: string | null;
  backoff_ms: number;
  next_attempt_at: string | null;
  created_at: string;
};

const ATTEMPT_COLUMNS =
  "id,job_kind,job_ref,alert_id,attempt_no,status,outcome,error,backoff_ms,next_attempt_at,created_at";

async function loadPolicy(supabase: any): Promise<RetryPolicy> {
  const { data } = await supabase
    .from("rollup_notify_settings")
    .select("max_retries,base_backoff_seconds")
    .limit(1)
    .maybeSingle();
  if (!data) return DEFAULT_RETRY_POLICY;
  return {
    ...DEFAULT_RETRY_POLICY,
    maxRetries: Number(data.max_retries ?? DEFAULT_RETRY_POLICY.maxRetries),
    baseBackoffSeconds: Number(data.base_backoff_seconds ?? DEFAULT_RETRY_POLICY.baseBackoffSeconds),
  };
}

export const listRetryAttempts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        jobKind: z.enum(["all", "rollup_requeue", "campaign_export_job"]).default("all"),
        limit: z.number().int().min(1).max(300).default(100),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: RetryAttemptRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    let q = (context.supabase as any)
      .from("rollup_retry_attempts")
      .select(ATTEMPT_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.jobKind !== "all") q = q.eq("job_kind", data.jobKind);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as RetryAttemptRow[], error: null };
  });

/**
 * Executa um ciclo de retentativa para um job específico, respeitando
 * backoff, limite de tentativas e limite de recorrência.
 */
export const runRetryCycle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        jobKind: z.enum(["rollup_requeue", "campaign_export_job"]),
        jobRef: z.string().max(128).optional(),
        alertId: z.string().uuid().optional(),
        days: z.number().int().min(1).max(180).default(7),
      })
      .parse(d),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      executed: boolean;
      reason: string;
      attemptNo: number;
      backoffMs: number;
      nextAttemptAt: string | null;
      outcome: string | null;
      error: string | null;
    }> => {
      await assertAdmin(context.supabase as any, context.userId);
      const supabase = context.supabase as any;
      const policy = await loadPolicy(supabase);

      let hq = supabase
        .from("rollup_retry_attempts")
        .select("job_kind,job_ref,attempt_no,status,created_at")
        .eq("job_kind", data.jobKind)
        .order("created_at", { ascending: false })
        .limit(50);
      hq = data.jobRef ? hq.eq("job_ref", data.jobRef) : hq.is("job_ref", null);
      const { data: history } = await hq;

      const decision = decideRollupRetry((history ?? []) as RetryAttemptLike[], { policy });

      if (!decision.shouldRetry) {
        await supabase.from("rollup_retry_attempts").insert({
          job_kind: data.jobKind,
          job_ref: data.jobRef ?? null,
          alert_id: data.alertId ?? null,
          attempt_no: decision.attemptNo,
          status: "skipped",
          outcome: decision.reason,
          backoff_ms: 0,
          actor_user_id: context.userId,
        });
        return {
          executed: false,
          reason: decision.reason,
          attemptNo: decision.attemptNo,
          backoffMs: 0,
          nextAttemptAt: null,
          outcome: decision.reason,
          error: null,
        };
      }

      let outcome: string | null = null;
      let errMsg: string | null = null;

      try {
        if (data.jobKind === "rollup_requeue") {
          const startedAt = new Date().toISOString();
          const { data: res, error } = await supabase.rpc("rollup_campaign_metrics", { _days: data.days });
          const first = Array.isArray(res) ? res[0] : res;
          const rows = Number(first?.rows_upserted ?? 0);
          errMsg = error?.message ?? null;
          outcome = error ? "erro" : `ok: ${rows} linha(s)`;
          await supabase.from("campaign_rollup_runs").insert({
            source: "retry",
            actor_user_id: context.userId,
            window_days: data.days,
            rows_upserted: error ? 0 : rows,
            status: error ? "error" : "success",
            error: error?.message ?? null,
            started_at: startedAt,
            finished_at: new Date().toISOString(),
          });
          if (!error && data.alertId) {
            await supabase
              .from("campaign_rollup_alerts")
              .update({
                requeued: true,
                requeue_result: `retry ok: ${rows} linha(s)`,
                resolved_at: new Date().toISOString(),
              })
              .eq("id", data.alertId);
          }
        } else {
          // Reenfileira o job de exportação para nova execução.
          const { error } = await supabase
            .from("campaign_export_jobs")
            .update({ status: "queued", error: null })
            .eq("id", data.jobRef);
          errMsg = error?.message ?? null;
          outcome = error ? "erro" : "job reenfileirado";
        }
      } catch (e) {
        errMsg = e instanceof Error ? e.message : "erro desconhecido";
        outcome = "erro";
      }

      await supabase.from("rollup_retry_attempts").insert({
        job_kind: data.jobKind,
        job_ref: data.jobRef ?? null,
        alert_id: data.alertId ?? null,
        attempt_no: decision.attemptNo,
        status: errMsg ? "failed" : "succeeded",
        outcome,
        error: errMsg,
        backoff_ms: decision.backoffMs,
        next_attempt_at: errMsg ? decision.nextAttemptAt : null,
        actor_user_id: context.userId,
      });

      if (data.alertId) {
        await supabase
          .from("campaign_rollup_alerts")
          .update({ retry_count: decision.attemptNo })
          .eq("id", data.alertId);
      }

      return {
        executed: true,
        reason: decision.reason,
        attemptNo: decision.attemptNo,
        backoffMs: decision.backoffMs,
        nextAttemptAt: errMsg ? decision.nextAttemptAt : null,
        outcome,
        error: errMsg,
      };
    },
  );
