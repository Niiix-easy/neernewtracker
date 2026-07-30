/**
 * MÓDULO INDEPENDENTE — Auditoria do "Corrigir agora" (server functions).
 * Toca apenas `recon_fix_audit`.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import type { ReconFixAuditRow } from "@/lib/recon-fix-audit";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,actor_user_id,actor_email,correlation_id,window_days,recompute_days,divergences_found,divergences_remaining,rows_upserted,steps,result,error,duration_ms,created_at";

export const listReconFixAudit = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(300).default(50),
        result: z.enum(["all", "success", "partial", "error"]).default("all"),
        search: z.string().max(120).default(""),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: ReconFixAuditRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    let q = (context.supabase as any)
      .from("recon_fix_audit")
      .select(COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.result !== "all") q = q.eq("result", data.result);
    if (data.search.trim()) q = q.ilike("correlation_id", `%${data.search.trim()}%`);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as ReconFixAuditRow[], error: null };
  });

export const recordReconFixAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        correlationId: z.string().min(4).max(120),
        windowDays: z.number().int().min(1).max(180),
        recomputeDays: z.number().int().min(0).max(180).nullable().default(null),
        divergencesFound: z.number().int().min(0).default(0),
        divergencesRemaining: z.number().int().min(0).nullable().default(null),
        rowsUpserted: z.number().int().min(0).nullable().default(null),
        steps: z
          .array(
            z.object({
              id: z.string(),
              label: z.string(),
              state: z.string(),
              durationMs: z.number().nullable().default(null),
              detail: z.string().nullable().default(null),
            }),
          )
          .default([]),
        result: z.enum(["success", "partial", "error"]),
        error: z.string().max(2000).nullable().default(null),
        durationMs: z.number().int().min(0).nullable().default(null),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; id: string | null; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const email = (context.claims as any)?.email ?? null;
    const { data: inserted, error } = await (context.supabase as any)
      .from("recon_fix_audit")
      .insert({
        actor_user_id: context.userId,
        actor_email: email,
        correlation_id: data.correlationId,
        window_days: data.windowDays,
        recompute_days: data.recomputeDays,
        divergences_found: data.divergencesFound,
        divergences_remaining: data.divergencesRemaining,
        rows_upserted: data.rowsUpserted,
        steps: data.steps,
        result: data.result,
        error: data.error,
        duration_ms: data.durationMs,
      })
      .select("id")
      .single();
    if (error) return { ok: false, id: null, error: error.message };
    return { ok: true, id: inserted.id as string, error: null };
  });
