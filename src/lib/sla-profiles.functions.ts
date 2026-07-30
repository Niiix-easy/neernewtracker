/**
 * MÓDULO INDEPENDENTE — Perfis de SLA (server functions admin-only).
 * Toca apenas `rollup_sla_profiles`.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertPermission } from "@/lib/admin-check";
import { z } from "zod";
import { normalizeProfile, validateProfile, type SlaProfile, type SlaProfileInput } from "@/lib/sla-profiles";
import { buildSnapshot } from "@/lib/sla-profile-versions";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,name,rollup_kind,scope_source,scope_campaign,window_days,target_hour_utc,max_delay_hours,max_failure_rate_pct,alerts_enabled,cooldown_minutes,active,version,notify_channels,notify_email,notify_slack_webhook,notify_webhook_url,created_at,updated_at";

const inputSchema = z.object({
  name: z.string().min(3).max(80),
  rollup_kind: z.enum(["daily", "incremental", "reconciliation", "export"]),
  scope_source: z.string().max(120).nullable().default(null),
  scope_campaign: z.string().max(120).nullable().default(null),
  window_days: z.number().int().min(1).max(90),
  target_hour_utc: z.number().int().min(0).max(23),
  max_delay_hours: z.number().gt(0).max(48),
  max_failure_rate_pct: z.number().min(0).max(100),
  alerts_enabled: z.boolean().default(true),
  cooldown_minutes: z.number().int().min(0).max(1440).default(60),
  active: z.boolean().default(true),
  notify_channels: z.array(z.enum(["internal", "email", "slack", "webhook"])).min(1).default(["internal"]),
  notify_email: z.string().max(200).nullable().default(null),
  notify_slack_webhook: z.string().max(500).nullable().default(null),
  notify_webhook_url: z.string().max(500).nullable().default(null),
});

/** Grava o snapshot versionado do perfil (histórico para rollback). */
async function recordVersion(
  context: any,
  profileId: string,
  version: number,
  input: SlaProfileInput,
  note: string | null,
): Promise<void> {
  await context.supabase.from("rollup_sla_profile_versions").insert({
    profile_id: profileId,
    version,
    snapshot: buildSnapshot(input),
    change_note: note,
    actor_user_id: context.userId,
    actor_email: (context.claims as any)?.email ?? null,
  });
}

export const listSlaProfiles = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ rows: SlaProfile[]; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "admin.view");
    const { data, error } = await (context.supabase as any)
      .from("rollup_sla_profiles")
      .select(COLUMNS)
      .order("created_at", { ascending: false });
    if (error) return { rows: [], error: error.message };
    return { rows: (data ?? []) as SlaProfile[], error: null };
  });

export const saveSlaProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().nullable().default(null),
        input: inputSchema,
        change_note: z.string().max(300).nullable().default(null),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; id: string | null; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "sla.profile.write");

    const normalized = normalizeProfile(data.input as SlaProfileInput);

    const { data: existing } = await (context.supabase as any)
      .from("rollup_sla_profiles")
      .select("id,name")
      .neq("id", data.id ?? "00000000-0000-0000-0000-000000000000");
    const names = ((existing ?? []) as { name: string }[]).map((r) => r.name);

    const check = validateProfile(normalized, names);
    if (!check.valid) return { ok: false, id: null, error: Object.values(check.errors).join(" ") };

    if (data.id) {
      const { data: current } = await (context.supabase as any)
        .from("rollup_sla_profiles")
        .select("version")
        .eq("id", data.id)
        .single();
      const nextVersion = Number(current?.version ?? 1) + 1;

      const { error } = await (context.supabase as any)
        .from("rollup_sla_profiles")
        .update({ ...normalized, version: nextVersion })
        .eq("id", data.id);
      if (error) return { ok: false, id: null, error: error.message };

      await recordVersion(context, data.id, nextVersion, normalized, data.change_note);
      return { ok: true, id: data.id, error: null };
    }

    const { data: created, error } = await (context.supabase as any)
      .from("rollup_sla_profiles")
      .insert({ ...normalized, version: 1, created_by: context.userId })
      .select("id")
      .single();
    if (error) return { ok: false, id: null, error: error.message };
    await recordVersion(context, created.id as string, 1, normalized, data.change_note ?? "Criação do perfil");
    return { ok: true, id: created.id as string, error: null };
  });

export const deleteSlaProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "sla.profile.write");
    const { error } = await (context.supabase as any).from("rollup_sla_profiles").delete().eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

export const toggleSlaProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), active: z.boolean() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "sla.profile.write");
    const { error } = await (context.supabase as any)
      .from("rollup_sla_profiles")
      .update({ active: data.active })
      .eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });
