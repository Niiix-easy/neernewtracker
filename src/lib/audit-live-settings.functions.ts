import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertAdmin(context: any) {
  const { data: isAdmin } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (!isAdmin) throw new Error("Forbidden");
}

export const getLiveThresholds = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { data, error } = await (context.supabase as any)
      .from("admin_live_thresholds")
      .select("duplicates, latency_ms, updated_at")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return {
      duplicates: data?.duplicates ?? 5,
      latencyMs: data?.latency_ms ?? 2000,
      updatedAt: data?.updated_at ?? null,
    };
  });

export const setLiveThresholds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: { duplicates: number; latencyMs: number }) =>
    z
      .object({
        duplicates: z.number().int().min(0).max(100000),
        latencyMs: z.number().int().min(0).max(600000),
      })
      .parse(raw),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await (context.supabase as any)
      .from("admin_live_thresholds")
      .upsert(
        {
          user_id: context.userId,
          duplicates: data.duplicates,
          latency_ms: data.latencyMs,
        },
        { onConflict: "user_id" },
      );
    if (error) throw new Error(error.message);
    return { ok: true };
  });
