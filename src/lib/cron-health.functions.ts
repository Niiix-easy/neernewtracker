import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const listCronHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase.rpc("admin_cron_health");
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const listCronRecentRuns = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) =>
    z.object({ jobId: z.number().int(), limit: z.number().int().min(1).max(200).default(20) }).parse(raw),
  )
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase.rpc("admin_cron_recent_runs", {
      _jobid: data.jobId,
      _limit: data.limit,
    });
    if (error) throw new Error(error.message);
    return rows ?? [];
  });
