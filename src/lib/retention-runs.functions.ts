/**
 * MÓDULO INDEPENDENTE — Histórico e métricas das execuções do cron de retenção.
 *
 * Somente leitura de `retention_cleanup_runs` (RLS: admin). Filtros por
 * período, origem e status. Usado pelo dashboard /admin/retention-runs.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { summarizeRetentionRuns, type RetentionRunRow } from "@/lib/retention-metrics";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,correlation_id,source,status,started_at,finished_at,duration_ms,deleted_total,tables_ok,tables_failed,metrics,error,actor_id,created_at";

const FilterSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  source: z.enum(["cron", "manual"]).optional(),
  status: z.enum(["success", "partial", "error", "skipped"]).optional(),
  correlationId: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).max(100_000).default(0),
});

export const listRetentionRuns = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => FilterSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = (context.supabase as any)
      .from("retention_cleanup_runs")
      .select(COLUMNS)
      .order("started_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.from) q = q.gte("started_at", data.from);
    if (data.to) q = q.lte("started_at", data.to);
    if (data.source) q = q.eq("source", data.source);
    if (data.status) q = q.eq("status", data.status);
    if (data.correlationId) q = q.ilike("correlation_id", `%${data.correlationId}%`);

    const { data: rows, error } = await q;
    if (error) return { rows: [] as RetentionRunRow[], stats: summarizeRetentionRuns([]), error: error.message };
    const list = (rows ?? []) as RetentionRunRow[];
    return { rows: list, stats: summarizeRetentionRuns(list), error: null as string | null };
  });

/** Detalhe de uma execução (logs estruturados + breakdown por tabela). */
export const getRetentionRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: row, error } = await (context.supabase as any)
      .from("retention_cleanup_runs")
      .select(COLUMNS)
      .eq("id", data.id)
      .maybeSingle();
    if (error) return { run: null as RetentionRunRow | null, error: error.message };
    return { run: (row ?? null) as RetentionRunRow | null, error: null as string | null };
  });
