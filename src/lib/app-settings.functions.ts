/**
 * Configurações globais do app (`public.app_settings`).
 *
 * Leitura aberta a qualquer usuário autenticado (via RLS).
 * Escrita restrita a admins (verificado por `has_role`).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

export const getGlobalAiEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ enabled: boolean }> => {
    const { data, error } = await context.supabase
      .from("app_settings")
      .select("value")
      .eq("key", "ai_enabled")
      .maybeSingle();
    if (error) throw new Error(error.message);
    const v = data?.value;
    const enabled = v === true || v === "true" || (typeof v === "object" && v !== null && (v as any).enabled === true) || v === undefined || v === null;
    return { enabled };
  });

const setSchema = z.object({ enabled: z.boolean() });

export const setGlobalAiEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => setSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("app_settings")
      .upsert(
        { key: "ai_enabled", value: data.enabled as unknown as never, updated_at: new Date().toISOString(), updated_by: context.userId },
        { onConflict: "key" },
      );
    if (error) throw new Error(error.message);
    await supabaseAdmin.from("admin_sensitive_audit").insert({
      actor_id: context.userId,
      action: "app_settings.ai_enabled",
      route: "/admin/usuarios",
      target: "ai_enabled",
      details: `enabled=${data.enabled}`,
      payload: { enabled: data.enabled } as never,
    });
    return { ok: true, enabled: data.enabled };
  });
