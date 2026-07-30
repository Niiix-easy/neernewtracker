/**
 * Fase 2 — Server functions de analytics multi-marketplace.
 *
 * Cobre: comparação por plataforma, ranking de produtos, estoque zerado,
 * alertas de queda de vendas (com regras configuráveis), DRE simplificado
 * e previsão de demanda via Lovable AI Gateway.
 *
 * Todas rodam com `requireSupabaseAuth` — RLS filtra pelo user_id.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const DaysInput = z
  .object({
    days: z.number().int().min(1).max(365).default(30),
    connectionId: z.string().uuid().optional(),
  })
  .default({ days: 30 });

const PlatformKpiInput = z.object({
  platform: z.enum(["shopify", "woocommerce", "nuvemshop", "hotmart", "kiwify", "eduzz", "mercadolivre", "shopee", "amazon"]),
  days: z.number().int().min(1).max(365).default(30),
});

const PLATFORM_KPI_META: Record<string, { title: string; focus: string; metricLabels: string[] }> = {
  shopify: { title: "Shopify", focus: "Loja própria", metricLabels: ["Ticket líquido", "Frete médio", "Margem"] },
  woocommerce: { title: "WooCommerce", focus: "Loja própria", metricLabels: ["Ticket líquido", "Frete médio", "Margem"] },
  nuvemshop: { title: "Nuvemshop", focus: "Loja própria", metricLabels: ["Ticket líquido", "Frete médio", "Margem"] },
  hotmart: { title: "Hotmart", focus: "Infoprodutos", metricLabels: ["Reembolsos", "Receita digital", "Conversão líquida"] },
  kiwify: { title: "Kiwify", focus: "Infoprodutos", metricLabels: ["Reembolsos", "Receita digital", "Conversão líquida"] },
  eduzz: { title: "Eduzz", focus: "Infoprodutos", metricLabels: ["Reembolsos", "Receita digital", "Conversão líquida"] },
  mercadolivre: { title: "Mercado Livre", focus: "Marketplace", metricLabels: ["Taxas", "Frete", "Ticket médio"] },
  shopee: { title: "Shopee", focus: "Marketplace", metricLabels: ["Taxas", "Frete", "Ticket médio"] },
  amazon: { title: "Amazon", focus: "Marketplace", metricLabels: ["Taxas", "FBA/Frete", "Ticket médio"] },
};

export const getMarketplacePlatformKpis = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PlatformKpiInput.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    const { data: orders, error } = await context.supabase
      .from("marketplace_orders")
      .select("connection_id, platform, gross_amount, fees_amount, shipping_amount, net_amount, ordered_at, status, items")
      .eq("user_id", context.userId)
      .eq("platform", data.platform)
      .gte("ordered_at", since);
    if (error) throw new Error(error.message);

    const { data: products, error: productsError } = await context.supabase
      .from("marketplace_products")
      .select("id, sku, title, stock, price, status")
      .eq("user_id", context.userId)
      .eq("platform", data.platform)
      .limit(500);
    if (productsError) throw new Error(productsError.message);

    const rows = orders ?? [];
    const gross = rows.reduce((sum, o) => sum + Number(o.gross_amount ?? 0), 0);
    const net = rows.reduce((sum, o) => sum + Number(o.net_amount ?? 0), 0);
    const fees = rows.reduce((sum, o) => sum + Number(o.fees_amount ?? 0), 0);
    const shipping = rows.reduce((sum, o) => sum + Number(o.shipping_amount ?? 0), 0);
    const refunded = rows.filter((o) => String(o.status ?? "").toLowerCase().includes("refund")).length;
    const criticalStock = (products ?? []).filter((p) => Number(p.stock ?? 0) <= 5).length;
    const itemMap = new Map<string, { sku: string; title: string; qty: number; revenue: number }>();
    for (const o of rows) {
      for (const it of ((o.items as any[]) ?? [])) {
        const key = String(it.sku ?? it.title ?? "").trim();
        if (!key) continue;
        const cur = itemMap.get(key) ?? { sku: String(it.sku ?? ""), title: String(it.title ?? key), qty: 0, revenue: 0 };
        const qty = Number(it.qty ?? 1);
        cur.qty += qty;
        cur.revenue += qty * Number(it.price ?? 0);
        itemMap.set(key, cur);
      }
    }
    const daily = new Map<string, number>();
    for (const o of rows) {
      const key = new Date(o.ordered_at ?? Date.now()).toISOString().slice(0, 10);
      daily.set(key, (daily.get(key) ?? 0) + Number(o.gross_amount ?? 0));
    }
    return {
      platform: data.platform,
      meta: PLATFORM_KPI_META[data.platform],
      period_days: data.days,
      summary: {
        orders: rows.length,
        gross,
        net,
        fees,
        shipping,
        refunded,
        avg_ticket: rows.length ? gross / rows.length : 0,
        margin_pct: gross ? (net / gross) * 100 : 0,
        fee_pct: gross ? (fees / gross) * 100 : 0,
        shipping_pct: gross ? (shipping / gross) * 100 : 0,
        products: products?.length ?? 0,
        critical_stock: criticalStock,
      },
      top_products: Array.from(itemMap.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 10),
      daily: Array.from(daily.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([date, gross]) => ({ date, gross })),
    };
  });

// ============================================================
// Comparação lado-a-lado entre marketplaces
// ============================================================
export const getSalesComparison = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => DaysInput.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    let q = context.supabase
      .from("marketplace_orders")
      .select(
        "connection_id, platform, gross_amount, fees_amount, shipping_amount, net_amount, ordered_at, status",
      )
      .eq("user_id", context.userId)
      .gte("ordered_at", since);
    if (data.connectionId) q = q.eq("connection_id", data.connectionId);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    const map = new Map<
      string,
      { platform: string; orders: number; gross: number; fees: number; shipping: number; net: number; refunded: number }
    >();
    for (const o of rows ?? []) {
      const cur =
        map.get(o.platform) ??
        map.set(o.platform, {
          platform: o.platform,
          orders: 0,
          gross: 0,
          fees: 0,
          shipping: 0,
          net: 0,
          refunded: 0,
        }).get(o.platform)!;
      cur.orders++;
      cur.gross += Number(o.gross_amount ?? 0);
      cur.fees += Number(o.fees_amount ?? 0);
      cur.shipping += Number(o.shipping_amount ?? 0);
      cur.net += Number(o.net_amount ?? 0);
      if (String(o.status ?? "").toLowerCase().includes("refund")) cur.refunded++;
    }
    return Array.from(map.values())
      .map((r) => ({
        ...r,
        avg_ticket: r.orders > 0 ? r.gross / r.orders : 0,
        margin_pct: r.gross > 0 ? (r.net / r.gross) * 100 : 0,
      }))
      .sort((a, b) => b.gross - a.gross);
  });

// ============================================================
// Ranking dos produtos mais vendidos (agrega items JSONB)
// ============================================================
export const getTopProducts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        days: z.number().int().min(1).max(365).default(30),
        connectionId: z.string().uuid().optional(),
        platform: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(20),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    let q = context.supabase
      .from("marketplace_orders")
      .select("connection_id, platform, items, ordered_at")
      .eq("user_id", context.userId)
      .gte("ordered_at", since);
    if (data.connectionId) q = q.eq("connection_id", data.connectionId);
    if (data.platform) q = q.eq("platform", data.platform);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    const agg = new Map<
      string,
      { sku: string; title: string; qty: number; revenue: number; platforms: Set<string> }
    >();
    for (const o of rows ?? []) {
      for (const it of (o.items as any[]) ?? []) {
        const key = String(it.sku ?? it.title ?? "").trim();
        if (!key) continue;
        const cur =
          agg.get(key) ??
          agg.set(key, {
            sku: String(it.sku ?? ""),
            title: String(it.title ?? key),
            qty: 0,
            revenue: 0,
            platforms: new Set(),
          }).get(key)!;
        const qty = Number(it.qty ?? 1);
        cur.qty += qty;
        cur.revenue += qty * Number(it.price ?? 0);
        cur.platforms.add(o.platform);
      }
    }
    return Array.from(agg.values())
      .map((r) => ({ ...r, platforms: Array.from(r.platforms) }))
      .sort((a, b) => b.qty - a.qty)
      .slice(0, data.limit);
  });

// ============================================================
// Produtos sem estoque / estoque crítico
// ============================================================
export const getStockAlerts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        threshold: z.number().int().min(0).max(1000).default(5),
        connectionId: z.string().uuid().optional(),
        platform: z.string().optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    let q = context.supabase
      .from("marketplace_products")
      .select("id, connection_id, platform, sku, title, stock, price, status, image_url")
      .eq("user_id", context.userId)
      .lte("stock", data.threshold)
      .order("stock", { ascending: true })
      .limit(200);
    if (data.connectionId) q = q.eq("connection_id", data.connectionId);
    if (data.platform) q = q.eq("platform", data.platform);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

// ============================================================
// Regras de alerta de queda de vendas — CRUD
// ============================================================
export const listSalesAlertRules = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("marketplace_sales_alert_rules")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

const RuleInput = z.object({
  id: z.string().uuid().optional(),
  platform: z.string().min(1),
  connection_id: z.string().uuid().nullable().optional(),
  threshold_pct: z.number().min(1).max(100).default(30),
  window_days: z.number().int().min(1).max(60).default(7),
  enabled: z.boolean().default(true),
  notify_slack: z.boolean().optional(),
  notify_email: z.boolean().optional(),
  email_to: z.string().email().nullable().optional(),
  min_notify_interval_minutes: z.number().int().min(0).max(10080).optional(),
  check_interval_minutes: z.number().int().min(15).max(43200).optional(),
});


export const saveSalesAlertRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => RuleInput.parse(d))
  .handler(async ({ data, context }) => {
    const row = { ...data, user_id: context.userId };
    const { data: saved, error } = await context.supabase
      .from("marketplace_sales_alert_rules")
      .upsert(row)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return saved;
  });

export const deleteSalesAlertRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("marketplace_sales_alert_rules")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ============================================================
// Avaliação de queda: compara janela recente vs anterior
// ============================================================
const DEFAULT_TEMPLATES: Record<string, { subject?: string; body: string }> = {
  slack: {
    body:
      "🔻 *Queda de vendas — {{platform}}* ({{window_days}}d)\n" +
      "Queda: *{{drop_pct}}%* (limite {{threshold_pct}}%)\n" +
      "Atual: {{current_money}}  •  Anterior: {{previous_money}}\n" +
      "{{top_products_block}}",
  },
  email: {
    subject: "[NerTracker] Queda de {{drop_pct}}% em {{platform}}",
    body:
      "Sua regra detectou queda de {{drop_pct}}% em {{platform}} na janela de {{window_days}} dias.\n\n" +
      "Faturamento atual: {{current_money}}\n" +
      "Faturamento anterior: {{previous_money}}\n" +
      "Limite configurado: {{threshold_pct}}%\n\n" +
      "{{top_products_block}}",
  },
  push: {
    subject: "Queda em {{platform}}",
    body: "{{drop_pct}}% abaixo do período anterior ({{current_money}} vs {{previous_money}}).",
  },
};

function renderTemplate(tpl: string, vars: Record<string, string>) {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => vars[k] ?? "");
}

function isInQuietWindow(prefs: any): boolean {
  if (!prefs) return false;
  const tz = prefs.timezone || "America/Sao_Paulo";
  let hour = 0;
  let weekday = 0;
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      hour12: false,
      weekday: "short",
    }).formatToParts(now);
    hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    const wd = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
    weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
  } catch {
    hour = new Date().getHours();
    weekday = new Date().getDay();
  }
  const qDays: number[] = Array.isArray(prefs.quiet_days) ? prefs.quiet_days : [];
  if (qDays.includes(weekday)) return true;
  const qs = prefs.quiet_hours_start;
  const qe = prefs.quiet_hours_end;
  if (qs == null || qe == null) return false;
  if (qs === qe) return false;
  return qs < qe ? hour >= qs && hour < qe : hour >= qs || hour < qe;
}

async function logDeliveryAttempt(
  supabase: any,
  userId: string,
  channel: string,
  status: "success" | "failed" | "pending",
  payload: any,
  error?: string | null,
) {
  await supabase.from("notification_delivery_attempts").insert({
    user_id: userId,
    channel,
    kind: "sales_drop",
    status,
    attempt: 1,
    payload,
    last_error: error ?? null,
    next_retry_at:
      status === "failed" ? new Date(Date.now() + 5 * 60_000).toISOString() : null,
  });
}

async function notifySalesDrop(opts: {
  supabase: any;
  userId: string;
  userSlackUrl?: string | null;
  ruleEmail?: string | null;
  platform: string;
  windowDays: number;
  dropPct: number;
  current: number;
  previous: number;
  threshold: number;
  topProducts?: Array<{ title: string; qty: number }>;
}): Promise<string[]> {
  const channels: string[] = [];
  const money = (n: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n);

  const { data: prefs } = await opts.supabase
    .from("user_notification_preferences")
    .select("*")
    .eq("user_id", opts.userId)
    .maybeSingle();
  const { data: tpls } = await opts.supabase
    .from("alert_message_templates")
    .select("*")
    .eq("user_id", opts.userId)
    .eq("kind", "sales_drop");
  const tplBy = new Map<string, any>((tpls ?? []).map((t: any) => [t.channel, t]));

  // Silêncio (horas + dias + timezone)
  if (isInQuietWindow(prefs)) return ["quiet_hours"];

  // Limite diário
  if (prefs) {
    const since = new Date(Date.now() - 86400_000).toISOString();
    const { count } = await opts.supabase
      .from("user_notification_send_log")
      .select("id", { head: true, count: "exact" })
      .eq("user_id", opts.userId)
      .gte("sent_at", since);
    if ((count ?? 0) >= Number(prefs.max_per_day ?? 20)) return ["rate_limited_daily"];
  }

  const topBlock =
    (opts.topProducts ?? []).length > 0
      ? "Top produtos:\n" +
        (opts.topProducts ?? [])
          .slice(0, 5)
          .map((p, i) => `${i + 1}. ${p.title} — ${p.qty}`)
          .join("\n")
      : "";

  const vars = {
    platform: opts.platform,
    window_days: String(opts.windowDays),
    drop_pct: opts.dropPct.toFixed(1),
    threshold_pct: String(opts.threshold),
    current_money: money(opts.current),
    previous_money: money(opts.previous),
    top_products_block: topBlock,
  };

  const slackAllowed = !prefs || prefs.slack_enabled !== false;
  if (opts.userSlackUrl && slackAllowed) {
    const tpl = tplBy.get("slack") ?? DEFAULT_TEMPLATES.slack;
    const text = renderTemplate(tpl.body_template ?? tpl.body, vars);
    let ok = false;
    let err: string | null = null;
    try {
      const r = await fetch(opts.userSlackUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      ok = r.ok;
      if (!r.ok) err = `HTTP ${r.status}`;
    } catch (e: any) {
      err = String(e?.message ?? e);
    }
    await logDeliveryAttempt(
      opts.supabase,
      opts.userId,
      "slack",
      ok ? "success" : "failed",
      { slack_webhook_url: opts.userSlackUrl, body: text, vars },
      err,
    );
    if (ok) {
      channels.push("slack");
      await opts.supabase
        .from("user_notification_send_log")
        .insert({ user_id: opts.userId, channel: "slack", kind: "sales_drop" });
    }
  }

  const emailDest = prefs?.email_address || opts.ruleEmail || null;
  const emailAllowed = prefs?.email_enabled !== false;
  if (emailDest && emailAllowed) {
    const tpl = tplBy.get("email") ?? DEFAULT_TEMPLATES.email;
    const body = renderTemplate(tpl.body_template ?? tpl.body, vars);
    const subject = renderTemplate(tpl.subject ?? DEFAULT_TEMPLATES.email.subject ?? "", vars);
    channels.push("email_queued");
    await logDeliveryAttempt(
      opts.supabase,
      opts.userId,
      "email",
      "pending",
      { to: emailDest, subject, body, vars },
    );
    await opts.supabase
      .from("user_notification_send_log")
      .insert({ user_id: opts.userId, channel: "email", kind: "sales_drop" });
  }

  if (prefs?.push_enabled) {
    const tpl = tplBy.get("push") ?? DEFAULT_TEMPLATES.push;
    const body = renderTemplate(tpl.body_template ?? tpl.body, vars);
    channels.push("push_queued");
    await logDeliveryAttempt(opts.supabase, opts.userId, "push", "pending", {
      title: `Queda em ${opts.platform}`,
      body,
      vars,
    });
  }
  return channels;
}


export const evaluateSalesDrops = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        source: z.enum(["manual", "cron"]).default("manual"),
        dryRun: z.boolean().default(false),
        ruleId: z.string().uuid().optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    let rq = context.supabase
      .from("marketplace_sales_alert_rules")
      .select("*")
      .eq("user_id", context.userId);
    if (data.ruleId) rq = rq.eq("id", data.ruleId);
    else rq = rq.eq("enabled", true);
    const { data: rules, error } = await rq;
    if (error) throw new Error(error.message);

    const { data: dest } = await context.supabase
      .from("alert_destinations")
      .select("slack_webhook_url, enabled")
      .eq("integration_key", "marketplace_sales")
      .maybeSingle();
    const slackUrl = dest?.enabled ? dest?.slack_webhook_url ?? null : null;

    const results: any[] = [];

    for (const r of rules ?? []) {
      const w = r.window_days as number;
      const now = Date.now();
      const startCurr = new Date(now - w * 86400_000).toISOString();
      const startPrev = new Date(now - 2 * w * 86400_000).toISOString();

      let base = context.supabase
        .from("marketplace_orders")
        .select("gross_amount, ordered_at")
        .eq("user_id", context.userId)
        .eq("platform", r.platform)
        .gte("ordered_at", startPrev);
      if (r.connection_id) base = base.eq("connection_id", r.connection_id);
      const { data: rows } = await base;

      let curr = 0;
      let prev = 0;
      for (const o of rows ?? []) {
        const t = new Date(o.ordered_at ?? 0).getTime();
        const amt = Number(o.gross_amount ?? 0);
        if (t >= new Date(startCurr).getTime()) curr += amt;
        else prev += amt;
      }
      const dropPct = prev > 0 ? ((prev - curr) / prev) * 100 : 0;
      const alert = dropPct >= Number(r.threshold_pct);

      // Top produtos da janela atual (para template)
      let topProducts: Array<{ title: string; qty: number }> = [];
      if (alert || data.dryRun) {
        let tq = context.supabase
          .from("marketplace_orders")
          .select("items")
          .eq("user_id", context.userId)
          .eq("platform", r.platform)
          .gte("ordered_at", startCurr);
        if (r.connection_id) tq = tq.eq("connection_id", r.connection_id);
        const { data: recent } = await tq;
        const tally = new Map<string, number>();
        for (const o of recent ?? []) {
          for (const it of (o.items as any[]) ?? []) {
            const key = String(it?.title ?? it?.name ?? "—");
            tally.set(key, (tally.get(key) ?? 0) + Number(it?.quantity ?? 1));
          }
        }
        topProducts = [...tally.entries()]
          .map(([title, qty]) => ({ title, qty }))
          .sort((a, b) => b.qty - a.qty)
          .slice(0, 5);
      }

      let channels: string[] = [];
      let notified = false;
      let cooldownActive = false;
      if (alert && !data.dryRun) {
        const cooldownMin = Number((r as any).min_notify_interval_minutes ?? 360);
        const last = r.last_notified_at ? new Date(r.last_notified_at).getTime() : 0;
        const canNotify = Date.now() - last >= cooldownMin * 60_000;
        cooldownActive = !canNotify;
        if (canNotify) {
          channels = await notifySalesDrop({
            supabase: context.supabase,
            userId: context.userId,
            userSlackUrl: (r as any).notify_slack !== false ? slackUrl : null,
            ruleEmail: (r as any).notify_email !== false ? (r as any).email_to ?? null : null,
            platform: r.platform,
            windowDays: w,
            dropPct,
            current: curr,
            previous: prev,
            threshold: Number(r.threshold_pct),
            topProducts,
          });
          notified = channels.length > 0 && !channels.includes("rate_limited_daily");
          if (notified) {
            await context.supabase
              .from("marketplace_sales_alert_rules")
              .update({
                last_notified_at: new Date().toISOString(),
                last_drop_pct: dropPct,
              })
              .eq("id", r.id);
          }
        }
      }

      if (!data.dryRun) {
        const interval = Number((r as any).check_interval_minutes ?? 1440);
        await context.supabase
          .from("marketplace_sales_alert_rules")
          .update({
            last_evaluated_at: new Date().toISOString(),
            next_run_at: new Date(Date.now() + interval * 60_000).toISOString(),
          })
          .eq("id", r.id);

        await context.supabase.from("marketplace_sales_alert_evaluations").insert({
          user_id: context.userId,
          rule_id: r.id,
          platform: r.platform,
          connection_id: r.connection_id ?? null,
          window_days: w,
          threshold_pct: Number(r.threshold_pct),
          current_gross: curr,
          previous_gross: prev,
          drop_pct: Number(dropPct.toFixed(2)),
          alert,
          notified,
          notification_channels: channels,
          source: data.source,
        });
      }

      results.push({
        rule_id: r.id,
        platform: r.platform,
        window_days: w,
        threshold_pct: Number(r.threshold_pct),
        current: curr,
        previous: prev,
        drop_pct: Number(dropPct.toFixed(2)),
        alert,
        notified,
        cooldown_active: cooldownActive,
        channels,
        top_products: topProducts,
        dry_run: data.dryRun,
      });


    }
    return results;
  });

export const listAlertEvaluations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        days: z.number().int().min(1).max(365).default(30),
        platform: z.string().optional(),
        onlyAlerts: z.boolean().default(false),
        limit: z.number().int().min(1).max(500).default(200),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    let q = context.supabase
      .from("marketplace_sales_alert_evaluations")
      .select("*")
      .eq("user_id", context.userId)
      .gte("evaluated_at", since)
      .order("evaluated_at", { ascending: false })
      .limit(data.limit);
    if (data.platform) q = q.eq("platform", data.platform);
    if (data.onlyAlerts) q = q.eq("alert", true);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });


// ============================================================
// DRE simplificado — Relatório financeiro
// ============================================================
const FinancialInput = z
  .object({
    days: z.number().int().min(1).max(365).default(30),
    from: z.string().optional(),
    to: z.string().optional(),
    platform: z.string().optional(),
    connectionId: z.string().uuid().optional(),
    limit: z.number().int().min(1).max(5000).default(500),
  })
  .default({ days: 30, limit: 500 });

export const getFinancialReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => FinancialInput.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const from =
      data.from ?? new Date(Date.now() - data.days * 86400_000).toISOString();
    const to = data.to ?? new Date().toISOString();
    let q = context.supabase
      .from("marketplace_orders")
      .select(
        "id, platform, connection_id, gross_amount, fees_amount, shipping_amount, net_amount, status, ordered_at, customer_name, items",
      )
      .eq("user_id", context.userId)
      .gte("ordered_at", from)
      .lte("ordered_at", to)
      .order("ordered_at", { ascending: false })
      .limit(data.limit);
    if (data.platform) q = q.eq("platform", data.platform);
    if (data.connectionId) q = q.eq("connection_id", data.connectionId);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    let gross = 0;
    let fees = 0;
    let shipping = 0;
    let net = 0;
    const byPlatform = new Map<
      string,
      { platform: string; orders: number; gross: number; fees: number; shipping: number; net: number }
    >();
    for (const r of rows ?? []) {
      const g = Number(r.gross_amount ?? 0);
      const f = Number(r.fees_amount ?? 0);
      const s = Number(r.shipping_amount ?? 0);
      const n = Number(r.net_amount ?? 0);
      gross += g;
      fees += f;
      shipping += s;
      net += n;
      const cur =
        byPlatform.get(r.platform) ??
        byPlatform.set(r.platform, {
          platform: r.platform,
          orders: 0,
          gross: 0,
          fees: 0,
          shipping: 0,
          net: 0,
        }).get(r.platform)!;
      cur.orders++;
      cur.gross += g;
      cur.fees += f;
      cur.shipping += s;
      cur.net += n;
    }
    return {
      filters: { from, to, platform: data.platform ?? null, connectionId: data.connectionId ?? null },
      totals: {
        gross,
        fees,
        shipping,
        net,
        margin_pct: gross > 0 ? (net / gross) * 100 : 0,
        orders: rows?.length ?? 0,
      },
      by_platform: Array.from(byPlatform.values())
        .map((p) => ({ ...p, margin_pct: p.gross > 0 ? (p.net / p.gross) * 100 : 0 }))
        .sort((a, b) => b.gross - a.gross),
      orders: rows ?? [],
    };
  });


// ============================================================
// Previsão de demanda com IA (Lovable AI Gateway)
// ============================================================
export const forecastDemand = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        historyDays: z.number().int().min(14).max(180).default(60),
        forecastDays: z.number().int().min(7).max(60).default(30),
        platform: z.string().optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const key = process.env.LOVABLE_API_KEY;
    if (!key) throw new Error("LOVABLE_API_KEY não configurada");

    const since = new Date(Date.now() - data.historyDays * 86400_000).toISOString();
    let q = context.supabase
      .from("marketplace_orders")
      .select("platform, gross_amount, ordered_at")
      .eq("user_id", context.userId)
      .gte("ordered_at", since);
    if (data.platform) q = q.eq("platform", data.platform);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    // Série diária por plataforma
    const daily = new Map<string, Map<string, number>>();
    for (const o of rows ?? []) {
      const day = String(o.ordered_at ?? "").slice(0, 10);
      if (!day) continue;
      const p = o.platform;
      if (!daily.has(p)) daily.set(p, new Map());
      const m = daily.get(p)!;
      m.set(day, (m.get(day) ?? 0) + Number(o.gross_amount ?? 0));
    }

    // Preenche dias faltantes com 0 para série contínua
    const allDaysSet = new Set<string>();
    for (const m of daily.values()) for (const d of m.keys()) allDaysSet.add(d);
    const allDays = Array.from(allDaysSet).sort();

    const series = Array.from(daily.entries()).map(([platform, m]) => {
      const days = allDays.map((date) => ({ date, gross: Number((m.get(date) ?? 0).toFixed(2)) }));
      const values = days.map((d) => d.gross);
      const mean = values.reduce((s, v) => s + v, 0) / (values.length || 1);
      const variance =
        values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length || 1);
      const stddev = Math.sqrt(variance);
      // Regressão linear simples (dias como x)
      const n = values.length;
      let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
      values.forEach((y, x) => {
        sumX += x;
        sumY += y;
        sumXY += x * y;
        sumXX += x * x;
      });
      const denom = n * sumXX - sumX * sumX;
      const slope = denom !== 0 ? (n * sumXY - sumX * sumY) / denom : 0;
      const intercept = (sumY - slope * sumX) / (n || 1);

      // Projeção pontual + banda de confiança (~1.96σ ≈ 95%)
      const projection: Array<{ date: string; forecast: number; lower: number; upper: number }> = [];
      const lastDate = allDays.length > 0 ? new Date(allDays[allDays.length - 1]) : new Date();
      for (let i = 1; i <= data.forecastDays; i++) {
        const point = Math.max(0, intercept + slope * (n - 1 + i));
        const band = 1.96 * stddev * Math.sqrt(1 + i / (n || 1));
        const d = new Date(lastDate);
        d.setDate(d.getDate() + i);
        projection.push({
          date: d.toISOString().slice(0, 10),
          forecast: Number(point.toFixed(2)),
          lower: Number(Math.max(0, point - band).toFixed(2)),
          upper: Number((point + band).toFixed(2)),
        });
      }
      return { platform, days, projection, mean, stddev, slope };
    });

    if (series.length === 0 || allDays.length < 3) {
      return {
        series: [],
        forecast: [],
        summary: "Sem dados de vendas suficientes para gerar previsão.",
        horizon_days: data.forecastDays,
      };
    }

    const prompt = `Você é um analista de previsão de demanda para e-commerce brasileiro.
Analise a série diária de faturamento bruto por marketplace abaixo (últimos ${data.historyDays} dias)
e gere uma previsão para os próximos ${data.forecastDays} dias.

DADOS:
${JSON.stringify(series.map((s) => ({ platform: s.platform, days: s.days }))).slice(0, 12000)}

Responda APENAS com JSON válido no formato:
{
  "forecast": [
    { "platform": "shopify", "next_period_gross": 12345.67, "trend": "alta|baixa|estavel", "confidence": 0.85, "insight": "texto curto" }
  ],
  "summary": "resumo executivo em 1-2 frases"
}`;

    let aiForecast: any[] = [];
    let summary = "";
    try {
      const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: "google/gemini-3-flash-preview",
          messages: [{ role: "user", content: prompt }],
          response_format: { type: "json_object" },
        }),
      });
      if (resp.status === 429)
        throw new Error("Limite de uso da IA atingido. Tente novamente em alguns minutos.");
      if (resp.status === 402)
        throw new Error("Créditos de IA esgotados. Adicione créditos ao workspace.");
      if (!resp.ok) throw new Error(`IA retornou ${resp.status}: ${await resp.text()}`);
      const json = await resp.json();
      const content = json?.choices?.[0]?.message?.content ?? "{}";
      const parsed = JSON.parse(content);
      aiForecast = Array.isArray(parsed.forecast) ? parsed.forecast : [];
      summary = String(parsed.summary ?? "");
    } catch (e) {
      summary = `Previsão estatística usada (IA indisponível: ${(e as Error).message}).`;
    }

    // Combina previsão estatística com insight da IA
    const combined = series.map((s) => {
      const sumProj = s.projection.reduce((a, b) => a + b.forecast, 0);
      const ai = aiForecast.find((f: any) => f.platform === s.platform);
      const trend = s.slope > s.mean * 0.02 ? "alta" : s.slope < -s.mean * 0.02 ? "baixa" : "estavel";
      return {
        platform: s.platform,
        next_period_gross: ai?.next_period_gross ?? Number(sumProj.toFixed(2)),
        trend: ai?.trend ?? trend,
        confidence: ai?.confidence ?? Math.max(0.3, Math.min(0.95, 1 - (s.stddev / (s.mean || 1)) * 0.3)),
        insight: ai?.insight ?? "Baseado em regressão linear da série histórica.",
      };
    });

    return {
      series,
      forecast: combined,
      summary,
      horizon_days: data.forecastDays,
    };

  });
