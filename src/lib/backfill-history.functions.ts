/**
 * Histórico de execuções de backfill (auditoria sensível, API history, etc.).
 * Inserções: qualquer admin autenticado grava sua própria execução.
 * Leitura: somente admins (RLS).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const recordSchema = z.object({
  source: z.string().min(1).max(80),
  status: z.enum(["success", "failure", "partial"]),
  eventsCount: z.number().int().min(0).default(0),
  durationMs: z.number().int().min(0).default(0),
  windowFrom: z.string().datetime().nullable().optional(),
  windowTo: z.string().datetime().nullable().optional(),
  error: z.string().max(2000).nullable().optional(),
  actorEmail: z.string().email().max(200).nullable().optional(),
});

export const recordBackfillRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => recordSchema.parse(raw))
  .handler(async ({ data, context }) => {
    const { data: inserted, error } = await context.supabase
      .from("backfill_history")
      .insert({
        source: data.source,
        status: data.status,
        events_count: data.eventsCount,
        duration_ms: data.durationMs,
        window_from: data.windowFrom ?? null,
        window_to: data.windowTo ?? null,
        error: data.error ?? null,
        actor_email: data.actorEmail ?? null,
      })
      .select("id, created_at")
      .single();
    if (error) throw new Error(error.message);
    return inserted;
  });

const listSchema = z
  .object({
    source: z.string().max(80).optional(),
    status: z.enum(["success", "failure", "partial"]).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    page: z.number().int().min(1).max(1000).default(1),
    pageSize: z.number().int().min(1).max(200).default(25),
  })
  .default({ page: 1, pageSize: 25 });

export const listBackfillHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => listSchema.parse(raw))
  .handler(async ({ data, context }) => {
    const start = (data.page - 1) * data.pageSize;
    const end = start + data.pageSize - 1;
    let q = context.supabase
      .from("backfill_history")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(start, end);
    if (data.source) q = q.eq("source", data.source);
    if (data.status) q = q.eq("status", data.status);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    const { data: rows, count, error } = await q;
    if (error) throw new Error(error.message);
    return { rows: rows ?? [], total: count ?? 0, page: data.page, pageSize: data.pageSize };
  });
