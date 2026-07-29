import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { classifyErrorType } from "@/lib/notification-trail-filters";
import {
  bucketByPeriod,
  computeExportRates,
  groupPersistentFailures,
  type AttemptRow,
  type DownloadRow,
} from "@/lib/export-metrics";

const Schema = z.object({
  windowHours: z.number().int().min(1).max(720).default(24),
  granularity: z.enum(["hour", "day"]).default("hour"),
  correlationId: z.string().max(200).nullable().default(null),
  errorType: z.string().max(40).nullable().default(null),
  minCount: z.number().int().min(1).max(100).default(1),
  format: z.string().max(10).nullable().default(null),
});

/** Métricas de falhas persistentes + saúde dos exports (429 / truncados). */
export const getExportObservability = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Schema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const since = new Date(Date.now() - data.windowHours * 3_600_000).toISOString();

    let attemptsQ = context.supabase
      .from("notification_attempt_log")
      .select("correlation_id, error, created_at, outcome")
      .gte("created_at", since)
      .in("outcome", ["failed", "exhausted", "error"])
      .order("created_at", { ascending: false })
      .limit(5000);
    if (data.correlationId) attemptsQ = attemptsQ.eq("correlation_id", data.correlationId);

    let downloadsQ = context.supabase
      .from("trail_export_downloads")
      .select("status, truncated, format, bytes, rows_returned, created_at, correlation_id")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(5000);
    if (data.format) downloadsQ = downloadsQ.eq("format", data.format);
    if (data.correlationId) downloadsQ = downloadsQ.eq("correlation_id", data.correlationId);

    const [{ data: attempts, error: aErr }, { data: downloads, error: dErr }] = await Promise.all([
      attemptsQ,
      downloadsQ,
    ]);
    if (aErr) throw new Error(aErr.message);
    if (dErr) throw new Error(dErr.message);

    const attemptRows = (attempts ?? []) as AttemptRow[];
    const downloadRows = (downloads ?? []) as DownloadRow[];

    let failures = groupPersistentFailures(attemptRows, classifyErrorType, data.minCount);
    if (data.errorType) failures = failures.filter((f) => f.errorType === data.errorType);

    return {
      since,
      windowHours: data.windowHours,
      failures: failures.slice(0, 200),
      failuresTotal: failures.reduce((s, f) => s + f.count, 0),
      rates: computeExportRates(downloadRows),
      series: bucketByPeriod(downloadRows, data.granularity),
    };
  });

/** Correlation_ids recentes — alimenta o seletor do export em lote. */
export const listRecentCorrelations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().int().min(1).max(200).default(50) }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: rows, error } = await context.supabase
      .from("notification_attempt_log")
      .select("correlation_id, created_at, outcome")
      .order("created_at", { ascending: false })
      .limit(1000);
    if (error) throw new Error(error.message);
    const seen = new Map<string, { correlationId: string; lastAt: string; attempts: number }>();
    for (const r of rows ?? []) {
      const cur = seen.get(r.correlation_id);
      if (cur) cur.attempts += 1;
      else seen.set(r.correlation_id, { correlationId: r.correlation_id, lastAt: r.created_at, attempts: 1 });
    }
    return [...seen.values()].slice(0, data.limit);
  });
