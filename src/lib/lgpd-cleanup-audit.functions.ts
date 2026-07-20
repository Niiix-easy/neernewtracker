/**
 * Trilha de auditoria do job `pg_cron` lgpd-cleanup.
 * Cada execução (POST /api/public/hooks/lgpd-cleanup) grava uma linha em
 * `public.lgpd_cleanup_runs` com quantos ZIPs foram varridos, removidos
 * e quais solicitações foram marcadas como expiradas.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const listSchema = z
  .object({
    from: z.string().optional(),
    to: z.string().optional(),
    onlyFailures: z.boolean().default(false),
    page: z.number().int().min(1).max(1000).default(1),
    pageSize: z.number().int().min(1).max(200).default(25),
  })
  .default({ onlyFailures: false, page: 1, pageSize: 25 });

export const listLgpdCleanupRuns = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => listSchema.parse(raw))
  .handler(async ({ data, context }) => {
    const start = (data.page - 1) * data.pageSize;
    const end = start + data.pageSize - 1;
    let q = context.supabase
      .from("lgpd_cleanup_runs")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(start, end);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    if (data.onlyFailures) q = q.eq("ok", false);
    const { data: rows, count, error } = await q;
    if (error) throw new Error(error.message);
    return { rows: rows ?? [], total: count ?? 0, page: data.page, pageSize: data.pageSize };
  });

export const lgpdCleanupSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const since = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    const { data, error } = await context.supabase
      .from("lgpd_cleanup_runs")
      .select("ok, scanned, removed, created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    const totalRuns = rows.length;
    const failures = rows.filter((r) => !r.ok).length;
    const totalRemoved = rows.reduce((acc, r) => acc + (r.removed ?? 0), 0);
    const totalScanned = rows.reduce((acc, r) => acc + (r.scanned ?? 0), 0);
    const lastRunAt = rows[0]?.created_at ?? null;
    return { totalRuns, failures, totalRemoved, totalScanned, lastRunAt, windowHours: 24 };
  });
