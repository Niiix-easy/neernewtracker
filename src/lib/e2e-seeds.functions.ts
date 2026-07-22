/**
 * Gerência de seeds de dados para testes E2E autenticados.
 * Cria/limpa/exporta um conjunto mínimo de linhas em marketplace_connections,
 * marketplace_orders, fiscal_documents e user_notification_preferences para
 * o usuário admin logado.
 *
 * Convenções de tagging (para localizar/remover apenas linhas de seed):
 *  - marketplace_connections.account_label     começa com "e2e-seed"
 *  - marketplace_orders.external_id            começa com "e2e-seed-"
 *  - fiscal_documents.ref                      começa com "e2e-seed-"
 *
 * Todas as operações são admin-only e executam com o token do usuário
 * (RLS aplicada). fiscal_documents é global — o seed usa ambiente "sandbox".
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

const SEED_TAG = "e2e-seed";
const SEED_REF_PREFIX = `${SEED_TAG}-`;

async function counts(supabase: any, userId: string) {
  const [mc, mo, fd, unp] = await Promise.all([
    supabase
      .from("marketplace_connections")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .like("account_label", `${SEED_TAG}%`),
    supabase
      .from("marketplace_orders")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .like("external_id", `${SEED_REF_PREFIX}%`),
    supabase
      .from("fiscal_documents")
      .select("id", { count: "exact", head: true })
      .like("ref", `${SEED_REF_PREFIX}%`),
    supabase
      .from("user_notification_preferences")
      .select("user_id", { count: "exact", head: true })
      .eq("user_id", userId),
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
    await assertAdmin(context.supabase as any, context.userId);
    return {
      tag: SEED_TAG,
      counts: await counts(context.supabase as any, context.userId),
    };
  });

export const createE2ESeeds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase as any, context.userId);
    const db = context.supabase as any;
    const now = new Date().toISOString();

    // 1) marketplace_connections — 3 plataformas
    const platforms = ["mercadolivre", "shopee", "shopify"] as const;
    const conns: Array<{ id: string; platform: string }> = [];
    for (const p of platforms) {
      const label = `${SEED_TAG} ${p}`;
      const { data } = await db
        .from("marketplace_connections")
        .upsert(
          {
            user_id: context.userId,
            platform: p,
            account_label: label,
            status: "connected",
            last_sync_at: now,
            credentials: {},
          },
          { onConflict: "user_id,platform,account_label" }
        )
        .select("id, platform")
        .single();
      if (data) conns.push(data as any);
    }

    // 2) marketplace_orders — um pedido por conexão
    for (let i = 0; i < conns.length; i++) {
      const c = conns[i];
      await db.from("marketplace_orders").upsert(
        {
          user_id: context.userId,
          connection_id: c.id,
          platform: c.platform,
          external_id: `${SEED_REF_PREFIX}${c.platform}-${i + 1}`,
          status: "paid",
          gross_amount: 129.9 + i * 5,
          fees_amount: 5,
          shipping_amount: 0,
          currency: "BRL",
          customer_name: "E2E Seed",
          items: [{ sku: "seed", qty: 1 }],
          ordered_at: now,
        },
        { onConflict: "connection_id,external_id" }
      );
    }

    // 3) fiscal_documents — NF-e sandbox (tabela global, uniqueness em provider+ref)
    await db.from("fiscal_documents").upsert(
      {
        provider: "focus_nfe",
        ref: `${SEED_REF_PREFIX}nfe-1`,
        kind: "nfe",
        status: "autorizado",
        environment: "homologacao",
        valor_total: 129.9,
        payload: { source: SEED_TAG, actor: context.userId },
      },
      { onConflict: "provider,ref" }
    );

    // 4) user_notification_preferences — default
    await db.from("user_notification_preferences").upsert(
      {
        user_id: context.userId,
        email_enabled: true,
        push_enabled: false,
        timezone: "America/Sao_Paulo",
      },
      { onConflict: "user_id" }
    );

    return { ok: true, counts: await counts(db, context.userId) };
  });

async function purge(db: any, userId: string) {
  await db
    .from("marketplace_orders")
    .delete()
    .eq("user_id", userId)
    .like("external_id", `${SEED_REF_PREFIX}%`);
  await db
    .from("marketplace_connections")
    .delete()
    .eq("user_id", userId)
    .like("account_label", `${SEED_TAG}%`);
  await db.from("fiscal_documents").delete().like("ref", `${SEED_REF_PREFIX}%`);
}

export const clearE2ESeeds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ confirm: z.literal(true) }).parse(i))
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase as any, context.userId);
    const db = context.supabase as any;
    await purge(db, context.userId);
    return { ok: true, counts: await counts(db, context.userId) };
  });

export const resetE2ESeeds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase as any, context.userId);
    const db = context.supabase as any;
    await purge(db, context.userId);
    return { ok: true, counts: await counts(db, context.userId) };
  });

export const exportE2ESeeds = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase as any, context.userId);
    const db = context.supabase as any;
    const [conns, orders, docs, prefs] = await Promise.all([
      db
        .from("marketplace_connections")
        .select("*")
        .eq("user_id", context.userId)
        .like("account_label", `${SEED_TAG}%`),
      db
        .from("marketplace_orders")
        .select("*")
        .eq("user_id", context.userId)
        .like("external_id", `${SEED_REF_PREFIX}%`),
      db.from("fiscal_documents").select("*").like("ref", `${SEED_REF_PREFIX}%`),
      db
        .from("user_notification_preferences")
        .select("*")
        .eq("user_id", context.userId),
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
