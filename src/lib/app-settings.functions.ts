/**
 * Configurações globais do app (`public.app_settings`).
 *
 * Leitura aberta a qualquer usuário autenticado (via RLS).
 * Escrita restrita a admins (verificado por `has_role`).
 * Alterações são registradas em `admin_sensitive_audit` com valor
 * anterior/novo para auditoria.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

function coerceEnabled(v: unknown): boolean {
  return (
    v === true ||
    v === "true" ||
    (typeof v === "object" && v !== null && (v as any).enabled === true) ||
    v === undefined ||
    v === null
  );
}

export const getGlobalAiEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ enabled: boolean }> => {
    const { data, error } = await context.supabase
      .from("app_settings")
      .select("value")
      .eq("key", "ai_enabled")
      .maybeSingle();
    if (error) throw new Error(error.message);
    return { enabled: coerceEnabled(data?.value) };
  });

const setSchema = z.object({ enabled: z.boolean() });

export const setGlobalAiEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => setSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Lê o valor atual para registrar prev/new na auditoria.
    const { data: prevRow } = await supabaseAdmin
      .from("app_settings")
      .select("value")
      .eq("key", "ai_enabled")
      .maybeSingle();
    const previous = coerceEnabled(prevRow?.value);

    const { error } = await supabaseAdmin
      .from("app_settings")
      .upsert(
        {
          key: "ai_enabled",
          value: data.enabled as unknown as never,
          updated_at: new Date().toISOString(),
          updated_by: context.userId,
        },
        { onConflict: "key" },
      );
    if (error) throw new Error(error.message);

    await supabaseAdmin.from("admin_sensitive_audit").insert({
      actor_id: context.userId,
      action: "app_settings.ai_enabled",
      route: "/admin/usuarios",
      target: "ai_enabled",
      details: `${previous} → ${data.enabled}`,
      payload: {
        scope: "global",
        previous,
        next: data.enabled,
      } as never,
    });
    return { ok: true, enabled: data.enabled, previous };
  });

const userToggleSchema = z.object({
  previous: z.boolean(),
  next: z.boolean(),
});

/**
 * Registra em auditoria a alteração da preferência de IA por um usuário
 * (a preferência em si vive no localStorage do cliente — aqui só logamos).
 */
export const logUserAiToggle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => userToggleSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("admin_sensitive_audit").insert({
      actor_id: context.userId,
      action: "user.ai_toggle",
      route: "/",
      target: context.userId,
      details: `${data.previous} → ${data.next}`,
      payload: {
        scope: "user",
        userId: context.userId,
        previous: data.previous,
        next: data.next,
      } as never,
    });
    return { ok: true };
  });
