/**
 * Métricas administrativas da fila interna de notificações.
 *
 * Exposto apenas para admins (RLS + checagem explícita de papel).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Filters = z.object({
  from: z.string().trim().min(1).nullable().optional(),
  to: z.string().trim().min(1).nullable().optional(),
  correlationId: z.string().trim().max(200).nullable().optional(),
});

export type QueueMetrics = {
  total: number;
  pending: number;
  delivered: number;
  failed: number;
  due: number;
  attemptBuckets: { label: string; count: number }[];
  topCorrelations: { correlationId: string; total: number; failed: number; pending: number }[];
  lastRun: {
    id: string;
    startedAt: string;
    finishedAt: string | null;
    requeued: number;
    exhausted: number;
    notified: number;
    correlations: string[];
    error: string | null;
  } | null;
  recentRuns: {
    id: string;
    startedAt: string;
    finishedAt: string | null;
    requeued: number;
    exhausted: number;
    notified: number;
    error: string | null;
  }[];
};

function bucketOf(attempts: number, max: number): string {
  if (attempts <= 0) return "0";
  if (attempts === 1) return "1";
  if (attempts <= 3) return "2-3";
  if (attempts < max) return `4-${max - 1}`;
  return `${max}+ (esgotado)`;
}

export const getNotificationQueueMetrics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Filters.parse(d ?? {}))
  .handler(async ({ data, context }): Promise<QueueMetrics> => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Acesso restrito a administradores.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let q = supabaseAdmin
      .from("app_notification_queue")
      .select("correlation_id, status, attempts, max_attempts, next_attempt_at, created_at")
      .order("created_at", { ascending: false })
      .limit(5000);
    if (data.from) q = q.gte("created_at", new Date(data.from).toISOString());
    if (data.to) q = q.lte("created_at", new Date(data.to).toISOString());
    if (data.correlationId) q = q.ilike("correlation_id", `%${data.correlationId}%`);

    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    const now = Date.now();
    const buckets = new Map<string, number>();
    const byCorr = new Map<string, { total: number; failed: number; pending: number }>();
    let pending = 0;
    let delivered = 0;
    let failed = 0;
    let due = 0;

    for (const r of rows ?? []) {
      const attempts = Number(r.attempts ?? 0);
      const max = Number(r.max_attempts ?? 5);
      const label = bucketOf(attempts, max);
      buckets.set(label, (buckets.get(label) ?? 0) + 1);

      if (r.status === "pending") {
        pending += 1;
        if (new Date(r.next_attempt_at).getTime() <= now) due += 1;
      } else if (r.status === "delivered") delivered += 1;
      else if (r.status === "failed") failed += 1;

      const key = String(r.correlation_id);
      const acc = byCorr.get(key) ?? { total: 0, failed: 0, pending: 0 };
      acc.total += 1;
      if (r.status === "failed") acc.failed += 1;
      if (r.status === "pending") acc.pending += 1;
      byCorr.set(key, acc);
    }

    let runsQuery = supabaseAdmin
      .from("notification_job_runs")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(20);
    if (data.from) runsQuery = runsQuery.gte("started_at", new Date(data.from).toISOString());
    if (data.to) runsQuery = runsQuery.lte("started_at", new Date(data.to).toISOString());
    const { data: runs } = await runsQuery;

    const mapped = (runs ?? []).map((r) => ({
      id: r.id,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      requeued: r.requeued,
      exhausted: r.exhausted,
      notified: r.notified,
      correlations: (r.correlations ?? []) as string[],
      error: r.error,
    }));

    const order = ["0", "1", "2-3"];
    const attemptBuckets = [...buckets.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => {
        const ia = order.indexOf(a.label);
        const ib = order.indexOf(b.label);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.label.localeCompare(b.label);
      });

    return {
      total: rows?.length ?? 0,
      pending,
      delivered,
      failed,
      due,
      attemptBuckets,
      topCorrelations: [...byCorr.entries()]
        .map(([correlationId, v]) => ({ correlationId, ...v }))
        .sort((a, b) => b.failed - a.failed || b.total - a.total)
        .slice(0, 20),
      lastRun: mapped[0] ?? null,
      recentRuns: mapped.map(({ correlations: _c, ...rest }) => rest),
    };
  });
