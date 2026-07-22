import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const upsertRun = z.object({
  suite: z.string().min(1),
  module: z.string().min(1),
  status: z.enum(["pending", "running", "passed", "failed", "skipped"]),
  duration_ms: z.number().int().nonnegative().optional(),
  logs: z.string().optional(),
  screenshot_url: z.string().url().optional().or(z.literal("")),
  har_url: z.string().url().optional().or(z.literal("")),
  video_url: z.string().url().optional().or(z.literal("")),
  error_message: z.string().optional(),
});

async function assertAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (error) throw new Error("role_check_failed");
  if (!data) throw new Error("forbidden");
}

export const listE2ERuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("e2e_test_runs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return { rows: data ?? [] };
  });

export const recordE2ERun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => upsertRun.parse(data))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: row, error } = await context.supabase
      .from("e2e_test_runs")
      .insert({
        ...data,
        screenshot_url: data.screenshot_url || null,
        har_url: data.har_url || null,
        video_url: data.video_url || null,
        recorded_by: context.userId,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return { row };
  });
