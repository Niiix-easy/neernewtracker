/**
 * Configuração global do cache offline (TTL em dias e limite de páginas).
 *
 * Armazenado em `app_settings` sob a chave `offline_cache_config`.
 * Leitura: qualquer autenticado. Escrita: apenas admins.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

const KEY = "offline_cache_config";

export type OfflineCacheConfig = { ttlDays: number; maxPages: number };
export const DEFAULT_OFFLINE_CACHE_CONFIG: OfflineCacheConfig = { ttlDays: 7, maxPages: 500 };

const schema = z.object({
  ttlDays: z.number().int().min(1).max(90),
  maxPages: z.number().int().min(10).max(10000),
});

function parse(value: unknown): OfflineCacheConfig {
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    const ttl = Number(v.ttlDays ?? v.ttl_days ?? DEFAULT_OFFLINE_CACHE_CONFIG.ttlDays);
    const max = Number(v.maxPages ?? v.max_pages ?? DEFAULT_OFFLINE_CACHE_CONFIG.maxPages);
    if (Number.isFinite(ttl) && Number.isFinite(max)) {
      return { ttlDays: ttl, maxPages: max };
    }
  }
  return DEFAULT_OFFLINE_CACHE_CONFIG;
}

export const getOfflineCacheConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OfflineCacheConfig> => {
    const { data, error } = await context.supabase
      .from("app_settings")
      .select("value")
      .eq("key", KEY)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return parse(data?.value);
  });

export const setOfflineCacheConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => schema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: prev } = await supabaseAdmin
      .from("app_settings")
      .select("value")
      .eq("key", KEY)
      .maybeSingle();
    const previous = parse(prev?.value);

    const { error } = await supabaseAdmin.from("app_settings").upsert(
      {
        key: KEY,
        value: data as unknown as never,
        updated_at: new Date().toISOString(),
        updated_by: context.userId,
      },
      { onConflict: "key" },
    );
    if (error) throw new Error(error.message);

    await supabaseAdmin.from("admin_sensitive_audit").insert({
      actor_id: context.userId,
      action: "app_settings.offline_cache_config",
      route: "/admin/offline-downloads",
      target: KEY,
      details: `ttlDays ${previous.ttlDays}→${data.ttlDays}, maxPages ${previous.maxPages}→${data.maxPages}`,
      payload: { previous, next: data } as never,
    });

    return { ok: true, config: data, previous };
  });
