/**
 * MÓDULO INDEPENDENTE — Server functions dos presets de filtros salvos e
 * compartilháveis (retention-runs e connection-tests).
 *
 * Dono gerencia os próprios presets; presets marcados como compartilhados são
 * legíveis por qualquer usuário autenticado via token do link.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  PRESET_SCOPES,
  generateShareToken,
  normalizePresetFilters,
  validatePresetName,
  type FilterPreset,
} from "@/lib/filter-presets";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,scope,name,filters,owner_user_id,shared,share_token,use_count,created_at,updated_at";

export const listFilterPresets = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ scope: z.enum(PRESET_SCOPES) }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await (context.supabase as any)
      .from("admin_filter_presets")
      .select(COLUMNS)
      .eq("scope", data.scope)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) return { rows: [] as FilterPreset[], error: error.message };
    return { rows: (rows ?? []) as FilterPreset[], error: null as string | null };
  });

export const saveFilterPreset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        scope: z.enum(PRESET_SCOPES),
        name: z.string().min(2).max(60),
        filters: z.record(z.string(), z.any()).default({}),
        shared: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const nameCheck = validatePresetName(data.name);
    if (!nameCheck.ok) throw new Error(nameCheck.error);
    const filters = normalizePresetFilters(data.scope, data.filters);
    const { data: row, error } = await (context.supabase as any)
      .from("admin_filter_presets")
      .insert({
        scope: data.scope,
        name: nameCheck.name,
        filters: filters as any,
        owner_user_id: context.userId,
        shared: data.shared,
        share_token: data.shared ? generateShareToken() : null,
      })
      .select(COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    return { preset: row as FilterPreset };
  });

export const updateFilterPreset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        scope: z.enum(PRESET_SCOPES),
        name: z.string().min(2).max(60).optional(),
        filters: z.record(z.string(), z.any()).optional(),
        shared: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const patch: Record<string, unknown> = {};
    if (data.name !== undefined) {
      const nameCheck = validatePresetName(data.name);
      if (!nameCheck.ok) throw new Error(nameCheck.error);
      patch.name = nameCheck.name;
    }
    if (data.filters !== undefined) patch.filters = normalizePresetFilters(data.scope, data.filters);
    if (data.shared !== undefined) {
      patch.shared = data.shared;
      patch.share_token = data.shared ? generateShareToken() : null;
    }
    const { data: row, error } = await (context.supabase as any)
      .from("admin_filter_presets")
      .update(patch)
      .eq("id", data.id)
      .eq("owner_user_id", context.userId)
      .select(COLUMNS)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return { preset: (row ?? null) as FilterPreset | null };
  });

export const deleteFilterPreset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await (context.supabase as any)
      .from("admin_filter_presets")
      .delete()
      .eq("id", data.id)
      .eq("owner_user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Resolve o preset a partir do token do link compartilhado. */
export const resolveSharedPreset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ token: z.string().min(6).max(64) }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await (context.supabase as any)
      .from("admin_filter_presets")
      .select(COLUMNS)
      .eq("share_token", data.token)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { preset: null as FilterPreset | null };
    await (context.supabase as any)
      .from("admin_filter_presets")
      .update({ use_count: (row.use_count ?? 0) + 1 })
      .eq("id", row.id)
      .then(
        () => undefined,
        () => undefined,
      );
    return { preset: row as FilterPreset };
  });
