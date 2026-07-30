/**
 * MÓDULO INDEPENDENTE — Status operacional único (server function).
 * Apenas leitura agregada; não altera nenhum registro.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import { buildSlaDays, summarizeSla, type SlaRunLike } from "@/lib/rollup-sla";
import type { OpsStatusInput } from "@/lib/ops-status";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const getOpsStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ days: z.number().int().min(1).max(90).default(14) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ status: OpsStatusInput; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const sb = context.supabase as any;
    const since = new Date(Date.now() - data.days * 86_400_000).toISOString();

    const empty: OpsStatusInput = {
      sla: null,
      openAlerts: 0,
      criticalAlerts: 0,
      pendingJobs: 0,
      blockedJobs: 0,
      nextRetryAt: null,
      failedNotifications: 0,
      lastFixAt: null,
    };

    const [runsRes, alertsRes, retriesRes, notifyRes, fixRes] = await Promise.all([
      sb
        .from("campaign_rollup_runs")
        .select("id,source,status,error,rows_upserted,window_days,started_at,finished_at")
        .gte("started_at", since)
        .order("started_at", { ascending: false })
        .limit(500),
      sb.from("rollup_sla_alerts").select("severity,acknowledged").eq("acknowledged", false).limit(500),
      sb
        .from("rollup_retry_attempts")
        .select("status,next_attempt_at")
        .gte("created_at", since)
        .order("next_attempt_at", { ascending: true })
        .limit(500),
      sb.from("rollup_notifications").select("status").gte("created_at", since).limit(500),
      sb.from("recon_fix_audit").select("created_at").order("created_at", { ascending: false }).limit(1),
    ]);

    const runs = (runsRes.data ?? []) as SlaRunLike[];
    const sla =
      runs.length > 0
        ? (() => {
            const s = summarizeSla(buildSlaDays(runs), runs);
            return {
              slaCompliancePct: s.slaCompliancePct,
              avgDelayHours: s.avgDelayHours,
              failureRatePct: s.failureRatePct,
              totalRuns: s.totalRuns,
              lastSuccessAt: s.lastSuccessAt,
              status: s.status,
            };
          })()
        : null;

    const alerts = (alertsRes.data ?? []) as { severity: string }[];
    const retries = (retriesRes.data ?? []) as { status: string; next_attempt_at: string | null }[];
    const notifications = (notifyRes.data ?? []) as { status: string }[];

    const pending = retries.filter((r) => ["pending", "scheduled", "requeued", "running"].includes(r.status));
    const nextRetryAt =
      pending
        .map((r) => r.next_attempt_at)
        .filter((v): v is string => Boolean(v))
        .sort()[0] ?? null;

    return {
      status: {
        ...empty,
        sla,
        openAlerts: alerts.length,
        criticalAlerts: alerts.filter((a) => a.severity === "critical").length,
        pendingJobs: pending.length,
        blockedJobs: retries.filter((r) => ["blocked", "exhausted", "dead"].includes(r.status)).length,
        nextRetryAt,
        failedNotifications: notifications.filter((n) => ["error", "failed"].includes(n.status)).length,
        lastFixAt: ((fixRes.data ?? [])[0]?.created_at as string | undefined) ?? null,
      },
      error: null,
    };
  });
