/**
 * Gerência de seeds de dados para testes E2E autenticados.
 * Cria/limpa/exporta um conjunto mínimo de linhas em marketplace_connections,
 * marketplace_orders, fiscal_documents e user_notification_preferences para
 * o usuário admin logado, permitindo rodar as suítes sem depender de dados
 * de produção.
 *
 * Todas as operações são admin-only, escritas via requireSupabaseAuth
 * (RLS aplicada com o token do usuário) e marcadas com um selo textual
 * que permite identificar/remover apenas as linhas de seed.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

const SEED_TAG = "e2e-seed";

async function counts(supabase: any, userId: string) {
  const [mc, mo, fd, unp] = await Promise.all([
    supabase.from("marketplace_connections").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("connection_notes", SEED_TAG),
    supabase.from("marketplace_orders").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("source_tag", SEED_TAG),
    supabase.from("fiscal_documents").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("notes", SEED_TAG),
    supabase.from("user_notification_preferences").select("user_id", { count: "exact", head: true }).eq("user_id", userId),
  ]);
  return {
    marketplace_connections: mc.count ?? 0,
    marketplace_orders: mo.count ?? 0,
    fiscal_documents: fd.count ?? 0,
    user_notification_preferences: unp.count ?? 0,
  };
}

export const getE2ESeedsStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    return { tag: SEED_TAG, counts: await counts(context.supabase, context.userId) };
  });

export const createE2ESeeds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const now = new Date().toISOString();

    // marketplace_connections — três plataformas
    const platforms = ["mercadolivre", "shopee", "shopify"] as const;
    const conns: any[] = [];
    for (const p of platforms) {
      const { data } = await context.supabase
        .from("marketplace_connections")
        .upsert(
          {
            user_id: context.userId,
            platform: p,
            status: "connected",
            connection_notes: SEED_TAG,
            last_synced_at: now,
          },
          { onConflict: "user_id,platform" }
        )
        .select("id, platform")
        .single();
      if (data) conns.push(data);
    }

    // marketplace_orders — 3 pedidos (um por plataforma)
    for (let i = 0; i < conns.length; i++) {
      const c = conns[i];
      await context.supabase.from("marketplace_orders").upsert(
        {
          user_id: context.userId,
          connection_id: c.id,
          platform: c.platform,
          external_order_id: `${SEED_TAG}-${c.platform}-${i + 1}`,
          status: "paid",
          total_cents: 12990 + i * 500,
          currency: "BRL",
          source_tag: SEED_TAG,
          ordered_at: now,
        },
        { onConflict: "user_id,platform,external_order_id" }
      );
    }

    // fiscal_documents — 1 NF-e sandbox
    await context.supabase.from("fiscal_documents").insert({
      user_id: context.userId,
      environment: "sandbox",
      document_type: "nfe",
      status: "authorized",
      external_ref: `${SEED_TAG}-nfe-1`,
      total_cents: 12990,
      notes: SEED_TAG,
    });

    // user_notification_preferences — garante linha default
    await context.supabase.from("user_notification_preferences").upsert(
      {
        user_id: context.userId,
        email_enabled: true,
        push_enabled: false,
        quiet_hours_start: "22:00",
        quiet_hours_end: "07:00",
        timezone: "America/Sao_Paulo",
      },
      { onConflict: "user_id" }
    );

    return { ok: true, counts: await counts(context.supabase, context.userId) };
  });

export const clearE2ESeeds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ confirm: z.literal(true) }).parse(i))
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    // Ordem importa por FKs: orders → connections; fiscal isolado.
    await context.supabase.from("marketplace_orders").delete().eq("user_id", context.userId).eq("source_tag", SEED_TAG);
    await context.supabase.from("marketplace_connections").delete().eq("user_id", context.userId).eq("connection_notes", SEED_TAG);
    await context.supabase.from("fiscal_documents").delete().eq("user_id", context.userId).eq("notes", SEED_TAG);
    return { ok: true, counts: await counts(context.supabase, context.userId) };
  });

export const resetE2ESeeds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    // clear + create em sequência, sem sair do handler protegido
    await context.supabase.from("marketplace_orders").delete().eq("user_id", context.userId).eq("source_tag", SEED_TAG);
    await context.supabase.from("marketplace_connections").delete().eq("user_id", context.userId).eq("connection_notes", SEED_TAG);
    await context.supabase.from("fiscal_documents").delete().eq("user_id", context.userId).eq("notes", SEED_TAG);
    return { ok: true, counts: await counts(context.supabase, context.userId), reseeded: false };
  });

export const exportE2ESeeds = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const [conns, orders, docs, prefs] = await Promise.all([
      context.supabase.from("marketplace_connections").select("*").eq("user_id", context.userId).eq("connection_notes", SEED_TAG),
      context.supabase.from("marketplace_orders").select("*").eq("user_id", context.userId).eq("source_tag", SEED_TAG),
      context.supabase.from("fiscal_documents").select("*").eq("user_id", context.userId).eq("notes", SEED_TAG),
      context.supabase.from("user_notification_preferences").select("*").eq("user_id", context.userId),
    ]);
    return {
      exported_at: new Date().toISOString(),
      tag: SEED_TAG,
      marketplace_connections: conns.data ?? [],
      marketplace_orders: orders.data ?? [],
      fiscal_documents: docs.data ?? [],
      user_notification_preferences: prefs.data ?? [],
    };
  });
