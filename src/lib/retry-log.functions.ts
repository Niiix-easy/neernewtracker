/**
 * MÓDULO INDEPENDENTE — Log detalhado de reenfileiramentos (server functions).
 * Lê apenas `rollup_retry_attempts`; nenhuma dependência dos outros painéis.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import type { RetryLogRow } from "@/lib/retry-log";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,job_kind,job_ref,alert_id,attempt_no,status,outcome,error,last_error,backoff_ms,duration_ms,next_attempt_at,created_at";

export const listRetryLog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        jobKind: z.enum(["all", "rollup_requeue", "campaign_export_job"]).default("all"),
        limit: z.number().int().min(1).max(500).default(300),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: RetryLogRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    let q = (context.supabase as any)
      .from("rollup_retry_attempts")
      .select(COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.jobKind !== "all") q = q.eq("job_kind", data.jobKind);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as RetryLogRow[], error: null };
  });
