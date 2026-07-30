/**
 * MÓDULO INDEPENDENTE — Limpeza dos dados semeados pelos testes E2E.
 * Chama a rotina idempotente `purge_e2e_seed_data()` (SECURITY DEFINER com
 * checagem interna de admin) e devolve o resultado já registrado na auditoria.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

type Ctx = { supabase: any; userId: string };

export type E2ePurgeResult = {
  attempts_removed: number;
  checkpoints_removed: number;
  status: "purged" | "noop";
};

/** Prévia (somente leitura) de quantos registros seriam removidos. */
export const previewE2eSeedData = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const [a, c] = await Promise.all([
      ctx.supabase
        .from("notification_attempt_log")
        .select("id", { count: "exact", head: true })
        .eq("source", "e2e"),
      ctx.supabase
        .from("export_checkpoints")
        .select("id", { count: "exact", head: true })
        .like("export_key", "e2e-%"),
    ]);
    return { attempts: a.count ?? 0, checkpoints: c.count ?? 0 };
  });

export const purgeE2eSeedData = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({}).passthrough().parse(d ?? {}))
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const { data, error } = await ctx.supabase.rpc("purge_e2e_seed_data");
    if (error) throw new Error(error.message);
    const row = (Array.isArray(data) ? data[0] : data) as E2ePurgeResult | undefined;
    return (
      row ?? { attempts_removed: 0, checkpoints_removed: 0, status: "noop" as const }
    );
  });

/** Últimos registros da limpeza na auditoria administrativa. */
export const listE2ePurgeAudit = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const { data, error } = await ctx.supabase
      .from("admin_sensitive_audit")
      .select("id, action, actor_id, details, payload, created_at")
      .eq("action", "purge_e2e_seed_data")
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) throw new Error(error.message);
    return data ?? [];
  });
