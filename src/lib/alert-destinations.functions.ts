import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const SeverityEnum = z.enum(["info", "warn", "error", "critical"]);

const UpsertSchema = z.object({
  integrationKey: z.string().min(1).max(64),
  slackWebhookUrl: z.string().url().max(500).optional().or(z.literal("")),
  emailTo: z.string().email().max(200).optional().or(z.literal("")),
  minSeverity: SeverityEnum.default("warn"),
  cooldownMinutes: z.number().int().min(0).max(1440).default(15),
  enabled: z.boolean().default(true),
});

async function assertAdmin(supabase: any, userId: string) {
  const { data } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (!data) throw new Error("Forbidden: admin only");
}

export const listAlertDestinations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("alert_destinations")
      .select("*")
      .order("integration_key", { ascending: true });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const upsertAlertDestination = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => UpsertSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const row = {
      integration_key: data.integrationKey,
      slack_webhook_url: data.slackWebhookUrl || null,
      email_to: data.emailTo || null,
      min_severity: data.minSeverity,
      cooldown_minutes: data.cooldownMinutes,
      enabled: data.enabled,
      updated_at: new Date().toISOString(),
      updated_by: context.userId,
    };
    const { data: out, error } = await context.supabase
      .from("alert_destinations")
      .upsert(row, { onConflict: "integration_key" })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return out;
  });

export const deleteAlertDestination = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await context.supabase
      .from("alert_destinations")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listAuthzEvents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(200).default(50),
        outcome: z.enum(["denied", "error", "ok", "all"]).default("all"),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const from = (data.page - 1) * data.pageSize;
    const to = from + data.pageSize - 1;
    let q = context.supabase
      .from("authz_events")
      .select("*", { count: "exact" })
      .order("at", { ascending: false })
      .range(from, to);
    if (data.outcome !== "all") q = q.eq("outcome", data.outcome);
    const { data: items, error, count } = await q;
    if (error) throw new Error(error.message);
    return {
      items: items ?? [],
      total: count ?? 0,
      page: data.page,
      pageSize: data.pageSize,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / data.pageSize)),
    };
  });
