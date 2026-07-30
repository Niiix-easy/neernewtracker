/**
 * MÓDULO INDEPENDENTE — Versões de perfis de SLA (server functions admin-only).
 * Toca `rollup_sla_profile_versions` e `rollup_sla_profiles`.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertPermission } from "@/lib/admin-check";
import { z } from "zod";
import { buildSnapshot, type SlaProfileVersion } from "@/lib/sla-profile-versions";
import { normalizeProfile, validateProfile, type SlaProfileInput } from "@/lib/sla-profiles";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS = "id,profile_id,version,snapshot,change_note,actor_user_id,actor_email,created_at";

export const listSlaProfileVersions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ profileId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ rows: SlaProfileVersion[]; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "admin.view");
    const { data: rows, error } = await (context.supabase as any)
      .from("rollup_sla_profile_versions")
      .select(COLUMNS)
      .eq("profile_id", data.profileId)
      .order("version", { ascending: false })
      .limit(100);
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as SlaProfileVersion[], error: null };
  });

/** Restaura o perfil para uma versão anterior, criando uma nova versão. */
export const rollbackSlaProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ versionId: z.string().uuid() }).parse(d))
  .handler(
    async ({ data, context }): Promise<{ ok: boolean; version: number | null; error: string | null }> => {
      await assertPermission(context.supabase as any, context.userId, "sla.profile.rollback");
      const sb = context.supabase as any;

      const { data: target, error: vErr } = await sb
        .from("rollup_sla_profile_versions")
        .select(COLUMNS)
        .eq("id", data.versionId)
        .single();
      if (vErr || !target) return { ok: false, version: null, error: vErr?.message ?? "Versão não encontrada." };

      const snapshot = normalizeProfile(buildSnapshot(target.snapshot as SlaProfileInput));

      const { data: others } = await sb
        .from("rollup_sla_profiles")
        .select("name")
        .neq("id", target.profile_id);
      const check = validateProfile(snapshot, ((others ?? []) as { name: string }[]).map((r) => r.name));
      if (!check.valid) return { ok: false, version: null, error: Object.values(check.errors).join(" ") };

      const { data: current } = await sb
        .from("rollup_sla_profiles")
        .select("version")
        .eq("id", target.profile_id)
        .single();
      const nextVersion = Number(current?.version ?? 1) + 1;

      const { error: uErr } = await sb
        .from("rollup_sla_profiles")
        .update({ ...snapshot, version: nextVersion })
        .eq("id", target.profile_id);
      if (uErr) return { ok: false, version: null, error: uErr.message };

      await sb.from("rollup_sla_profile_versions").insert({
        profile_id: target.profile_id,
        version: nextVersion,
        snapshot,
        change_note: `Rollback para a versão v${target.version}`,
        actor_user_id: context.userId,
        actor_email: (context.claims as any)?.email ?? null,
      });

      return { ok: true, version: nextVersion, error: null };
    },
  );
