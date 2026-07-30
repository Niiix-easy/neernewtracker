/**
 * Server functions para conexões multi-marketplace (Shopify, WooCommerce,
 * Nuvemshop, Hotmart, Kiwify, Eduzz, Mercado Livre, Shopee).
 *
 * RLS: cada usuário só vê/mexe nas suas conexões (admin vê todas via policy).
 * As credenciais reais (tokens/API keys) devem ser fornecidas pelo usuário
 * final por conta — este módulo só persiste o que o usuário informar via UI.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const MARKETPLACE_PLATFORMS = [
  { id: "shopify", label: "Shopify", fields: ["shop_domain", "access_token"] },
  { id: "woocommerce", label: "WooCommerce", fields: ["site_url", "consumer_key", "consumer_secret"] },
  { id: "nuvemshop", label: "Nuvemshop / Tiendanube", fields: ["store_id", "access_token"] },
  { id: "hotmart", label: "Hotmart", fields: ["client_id", "client_secret", "basic_token"] },
  { id: "kiwify", label: "Kiwify", fields: ["account_id", "api_token", "webhook_secret"] },
  { id: "eduzz", label: "Eduzz", fields: ["publisher_id", "api_key"] },
  { id: "mercadolivre", label: "Mercado Livre", fields: ["seller_id", "access_token", "refresh_token"] },
  { id: "shopee", label: "Shopee", fields: ["shop_id", "partner_id", "partner_key"] },
  {
    id: "amazon",
    label: "Amazon (SP-API)",
    fields: ["seller_id", "marketplace_id", "refresh_token", "client_id", "client_secret", "region"],
  },
] as const;

export type MarketplacePlatform = (typeof MARKETPLACE_PLATFORMS)[number]["id"];

const PlatformEnum = z.enum([
  "shopify",
  "woocommerce",
  "nuvemshop",
  "hotmart",
  "kiwify",
  "eduzz",
  "mercadolivre",
  "shopee",
  "amazon",
]);

const UpsertInput = z.object({
  id: z.string().uuid().optional(),
  platform: PlatformEnum,
  accountLabel: z.string().min(1).max(80),
  credentials: z.record(z.string(), z.string().max(4000)),
});

export const listMarketplaceConnections = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("marketplace_connections")
      .select("id, platform, account_label, status, last_sync_at, error_message, created_at, updated_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

/**
 * Retorna as conexões incluindo apenas os campos `expires_at`/`token_expires_at`
 * do JSON de credenciais — para a tela de reautorização. Não expõe tokens.
 */
export const listMarketplaceConnectionsForReauth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("marketplace_connections")
      .select("id, platform, account_label, status, last_sync_at, error_message, credentials, created_at, updated_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((c: any) => ({
      id: c.id,
      platform: c.platform,
      account_label: c.account_label,
      status: c.status,
      last_sync_at: c.last_sync_at,
      error_message: c.error_message,
      created_at: c.created_at,
      updated_at: c.updated_at,
      expires_at: c.credentials?.expires_at ?? c.credentials?.token_expires_at ?? null,
    }));
  });

export const upsertMarketplaceConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => UpsertInput.parse(d))
  .handler(async ({ data, context }) => {
    const { assertWriteAccess } = await import("@/lib/access.server");
    await assertWriteAccess(context.userId);
    const payload = {
      user_id: context.userId,
      platform: data.platform,
      account_label: data.accountLabel,
      credentials: data.credentials as never,
      status: "connected" as const,
      error_message: null,
    };
    const isReconnect = Boolean(data.id);
    let row: any;
    let ok = true;
    let errMsg: string | null = null;
    try {
      if (data.id) {
        const { data: r, error } = await context.supabase
          .from("marketplace_connections")
          .update(payload)
          .eq("id", data.id)
          .eq("user_id", context.userId)
          .select("*")
          .single();
        if (error) throw new Error(error.message);
        row = r;
      } else {
        const { data: r, error } = await context.supabase
          .from("marketplace_connections")
          .insert(payload)
          .select("*")
          .single();
        if (error) throw new Error(error.message);
        row = r;
      }
    } catch (e) {
      ok = false;
      errMsg = e instanceof Error ? e.message : String(e);
    }

    // Auditoria da ação de reconectar (sem tokens no payload)
    if (isReconnect) {
      await context.supabase.from("admin_sensitive_audit").insert({
        action: "marketplace_credential_reconnect",
        actor_id: context.userId,
        route: "/marketplaces/credentials",
        target: `marketplace_connections:${data.id}`,
        details: ok ? "Credenciais atualizadas via reconectar" : `Reconectar falhou: ${errMsg}`,
        payload: {
          platform: data.platform,
          account_label: data.accountLabel,
          connection_id: data.id,
          fields_changed: Object.keys(data.credentials),
          ok,
          error: errMsg,
        },
      });
    }
    if (!ok) throw new Error(errMsg ?? "Falha ao salvar");
    return row;
  });


export const deleteMarketplaceConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { assertWriteAccess } = await import("@/lib/access.server");
    await assertWriteAccess(context.userId);
    const { error } = await context.supabase
      .from("marketplace_connections")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
