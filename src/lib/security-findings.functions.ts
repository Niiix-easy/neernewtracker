import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const upsertSchema = z.object({
  scanner_name: z.string().min(1),
  internal_id: z.string().min(1),
  finding_name: z.string().optional(),
  severity: z.enum(["info", "warn", "error", "critical"]).default("warn"),
  status: z.enum(["open", "fixed", "ignored"]),
  rationale: z.string().optional(),
  evidence_url: z.string().url().optional().or(z.literal("")),
  commit_sha: z.string().optional(),
});

async function assertAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (error) throw new Error("role_check_failed");
  if (!data) throw new Error("forbidden");
}

export const listSecurityFindings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("security_findings_log")
      .select("*")
      .order("handled_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    return { rows: data ?? [] };
  });

export const recordSecurityFinding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => upsertSchema.parse(data))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const payload = {
      ...data,
      evidence_url: data.evidence_url || null,
      handled_by: context.userId,
      handled_at: new Date().toISOString(),
    };
    const { data: row, error } = await context.supabase
      .from("security_findings_log")
      .insert(payload)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return { row };
  });
