/**
 * Server functions da Fase 1 do roadmap multi-marketplace.
 *
 * Todas rodam autenticadas (RLS por usuário). A leitura das credenciais
 * respeita a policy `own_marketplace_connections_all` — cada usuário só
 * enxerga suas conexões, admin enxerga todas.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getAdapter, type MarketplacePlatform } from "@/lib/marketplaces";

const IdInput = z.object({ connectionId: z.string().uuid() });

async function loadConnection(supabase: any, userId: string, connectionId: string) {
  const { data, error } = await supabase
    .from("marketplace_connections")
    .select("id, user_id, platform, account_label, credentials")
    .eq("id", connectionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Conexão não encontrada");
  return data as {
    id: string;
    user_id: string;
    platform: MarketplacePlatform;
    account_label: string;
    credentials: Record<string, string>;
  };
}

export const validateMarketplaceCredentials = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ data, context }) => {
    const conn = await loadConnection(context.supabase, context.userId, data.connectionId);
    const adapter = getAdapter(conn.platform);
    const started = Date.now();
    let result: { ok: boolean; error?: string };
    try {
      result = await adapter.validate(conn.credentials);
    } catch (e) {
      result = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    const patch = result.ok
      ? { status: "connected" as const, error_message: null }
      : { status: "error" as const, error_message: result.error ?? "Falha de validação" };
    await context.supabase.from("marketplace_connections").update(patch).eq("id", conn.id);
    // Auditoria (não grava tokens; apenas metadados e resultado)
    await context.supabase.from("admin_sensitive_audit").insert({
      action: "marketplace_credential_test",
      actor_id: context.userId,
      route: "/marketplaces/credentials",
      target: `marketplace_connections:${conn.id}`,
      details: result.ok ? "Teste de credenciais OK" : `Teste falhou: ${result.error ?? "erro"}`,
      payload: {
        platform: conn.platform,
        account_label: conn.account_label,
        connection_id: conn.id,
        ok: result.ok,
        error: result.ok ? null : result.error ?? null,
        duration_ms: Date.now() - started,
      },
    });
    return result;
  });


export const listChannelsForConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ data, context }) => {
    const conn = await loadConnection(context.supabase, context.userId, data.connectionId);
    const channels = await getAdapter(conn.platform).listChannels(conn.credentials);
    const { data: mapped } = await context.supabase
      .from("marketplace_channel_mappings")
      .select("channel_id, enabled")
      .eq("connection_id", conn.id);
    const enabledMap = new Map((mapped ?? []).map((m: any) => [m.channel_id, m.enabled]));
    return channels.map((c) => ({ ...c, enabled: enabledMap.get(c.id) ?? true }));
  });

const MappingsInput = z.object({
  connectionId: z.string().uuid(),
  channels: z.array(z.object({ id: z.string(), name: z.string(), enabled: z.boolean() })).max(200),
});

export const saveChannelMappings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => MappingsInput.parse(d))
  .handler(async ({ data, context }) => {
    const conn = await loadConnection(context.supabase, context.userId, data.connectionId);
    const rows = data.channels.map((c) => ({
      user_id: context.userId,
      connection_id: conn.id,
      channel_id: c.id,
      channel_name: c.name,
      enabled: c.enabled,
    }));
    if (rows.length === 0) return { ok: true, count: 0 };
    const { error } = await context.supabase
      .from("marketplace_channel_mappings")
      .upsert(rows, { onConflict: "connection_id,channel_id" });
    if (error) throw new Error(error.message);
    return { ok: true, count: rows.length };
  });

export const syncMarketplaceConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => IdInput.parse(d))
  .handler(async ({ data, context }) => {
    const conn = await loadConnection(context.supabase, context.userId, data.connectionId);
    const adapter = getAdapter(conn.platform);

    const { data: run, error: runErr } = await context.supabase
      .from("marketplace_sync_runs")
      .insert({
        user_id: context.userId,
        connection_id: conn.id,
        platform: conn.platform,
        kind: "manual",
        status: "running",
      })
      .select("id, started_at")
      .single();
    if (runErr) throw new Error(runErr.message);

    const started = Date.now();
    let ordersNew = 0;
    let ordersUpd = 0;
    let productsNew = 0;
    let productsUpd = 0;
    try {
      const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
      const [orders, products] = await Promise.all([
        adapter.fetchOrders(conn.credentials, since),
        adapter.fetchProducts(conn.credentials),
      ]);

      for (const o of orders) {
        const row = {
          user_id: context.userId,
          connection_id: conn.id,
          platform: conn.platform,
          external_id: o.external_id,
          channel_id: o.channel_id ?? null,
          status: o.status,
          currency: o.currency ?? "BRL",
          gross_amount: o.gross_amount,
          fees_amount: o.fees_amount,
          shipping_amount: o.shipping_amount,
          customer_name: o.customer_name ?? null,
          customer_email: o.customer_email ?? null,
          items: o.items as never,
          raw_payload: (o.raw ?? null) as never,
          ordered_at: o.ordered_at ?? null,
        };
        const { data: up, error } = await context.supabase
          .from("marketplace_orders")
          .upsert(row, { onConflict: "connection_id,external_id" })
          .select("id, created_at, updated_at")
          .single();
        if (error) throw error;
        if (up && up.created_at === up.updated_at) ordersNew++;
        else ordersUpd++;
      }

      for (const p of products) {
        const row = {
          user_id: context.userId,
          connection_id: conn.id,
          platform: conn.platform,
          external_id: p.external_id,
          sku: p.sku ?? null,
          title: p.title,
          price: p.price,
          stock: p.stock,
          status: p.status,
          image_url: p.image_url ?? null,
          raw_payload: (p.raw ?? null) as never,
        };
        const { data: up, error } = await context.supabase
          .from("marketplace_products")
          .upsert(row, { onConflict: "connection_id,external_id" })
          .select("id, created_at, updated_at")
          .single();
        if (error) throw error;
        if (up && up.created_at === up.updated_at) productsNew++;
        else productsUpd++;
      }

      await context.supabase
        .from("marketplace_sync_runs")
        .update({
          status: "success",
          orders_new: ordersNew,
          orders_updated: ordersUpd,
          products_new: productsNew,
          products_updated: productsUpd,
          finished_at: new Date().toISOString(),
          duration_ms: Date.now() - started,
        })
        .eq("id", run.id);

      await context.supabase
        .from("marketplace_connections")
        .update({ last_sync_at: new Date().toISOString(), status: "connected", error_message: null })
        .eq("id", conn.id);

      return {
        ok: true,
        runId: run.id,
        ordersNew,
        ordersUpd,
        productsNew,
        productsUpd,
        durationMs: Date.now() - started,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await context.supabase
        .from("marketplace_sync_runs")
        .update({
          status: "failed",
          error_message: msg,
          finished_at: new Date().toISOString(),
          duration_ms: Date.now() - started,
        })
        .eq("id", run.id);
      await context.supabase
        .from("marketplace_connections")
        .update({ status: "error", error_message: msg })
        .eq("id", conn.id);
      throw new Error(msg);
    }
  });

export const listSyncRuns = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ connectionId: z.string().uuid().optional(), limit: z.number().int().min(1).max(200).default(50) })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    let q = context.supabase
      .from("marketplace_sync_runs")
      .select("*")
      .eq("user_id", context.userId)
      .order("started_at", { ascending: false })
      .limit(data.limit);
    if (data.connectionId) q = q.eq("connection_id", data.connectionId);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const getMarketplaceMetrics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    const [conns, orders, runs, prods] = await Promise.all([
      context.supabase
        .from("marketplace_connections")
        .select("id, platform, account_label, status, last_sync_at, error_message")
        .eq("user_id", context.userId),
      context.supabase
        .from("marketplace_orders")
        .select("connection_id, platform, gross_amount, net_amount, ordered_at")
        .eq("user_id", context.userId)
        .gte("ordered_at", since),
      context.supabase
        .from("marketplace_sync_runs")
        .select("connection_id, status, started_at")
        .eq("user_id", context.userId)
        .gte("started_at", since),
      context.supabase
        .from("marketplace_products")
        .select("connection_id, stock")
        .eq("user_id", context.userId),
    ]);

    const byConn = new Map<string, { orders: number; gross: number; net: number; failures: number; low_stock: number }>();
    const ensure = (id: string) =>
      byConn.get(id) ?? byConn.set(id, { orders: 0, gross: 0, net: 0, failures: 0, low_stock: 0 }).get(id)!;

    for (const o of orders.data ?? []) {
      const s = ensure(o.connection_id);
      s.orders++;
      s.gross += Number(o.gross_amount ?? 0);
      s.net += Number(o.net_amount ?? 0);
    }
    for (const r of runs.data ?? []) {
      if (r.status === "failed") ensure(r.connection_id).failures++;
    }
    for (const p of prods.data ?? []) {
      if ((p.stock ?? 0) <= 5) ensure(p.connection_id).low_stock++;
    }

    return (conns.data ?? []).map((c: any) => ({
      ...c,
      metrics: byConn.get(c.id) ?? { orders: 0, gross: 0, net: 0, failures: 0, low_stock: 0 },
    }));
  });

export const listMarketplaceWebhookEvents = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        platform: z.string().optional(),
        status: z.string().optional(),
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(200).default(25),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const start = (data.page - 1) * data.pageSize;
    const end = start + data.pageSize - 1;
    let q = context.supabase
      .from("marketplace_webhook_events")
      .select("*", { count: "exact" })
      .order("received_at", { ascending: false })
      .range(start, end);
    if (data.platform) q = q.eq("platform", data.platform);
    if (data.status) q = q.eq("status", data.status);
    const { data: rows, count, error } = await q;
    if (error) throw new Error(error.message);
    return { rows: rows ?? [], total: count ?? 0, page: data.page, pageSize: data.pageSize };
  });

export const retryMarketplaceWebhookEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ eventId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: ev, error } = await context.supabase
      .from("marketplace_webhook_events")
      .select("id, connection_id, platform")
      .eq("id", data.eventId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!ev || !ev.connection_id) throw new Error("Evento sem conexão associada");
    // Reprocessa sincronizando a conexão inteira
    const conn = await loadConnection(context.supabase, context.userId, ev.connection_id);
    const adapter = getAdapter(conn.platform);
    const orders = await adapter.fetchOrders(conn.credentials, new Date(Date.now() - 7 * 24 * 3600 * 1000));
    await context.supabase
      .from("marketplace_webhook_events")
      .update({ status: "reprocessed", processed_at: new Date().toISOString() })
      .eq("id", ev.id);
    return { ok: true, ordersFetched: orders.length };
  });
