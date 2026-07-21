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
export const evaluateSalesDrops = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: rules, error } = await context.supabase
      .from("marketplace_sales_alert_rules")
      .select("*")
      .eq("user_id", context.userId)
      .eq("enabled", true);
    if (error) throw new Error(error.message);

    const results: Array<{
      rule_id: string;
      platform: string;
      window_days: number;
      threshold_pct: number;
      current: number;
      previous: number;
      drop_pct: number;
      alert: boolean;
    }> = [];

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

      if (alert) {
        await context.supabase
          .from("marketplace_sales_alert_rules")
          .update({ last_notified_at: new Date().toISOString(), last_drop_pct: dropPct })
          .eq("id", r.id);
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
      });
    }
    return results;
  });

// ============================================================
// DRE simplificado — Relatório financeiro
// ============================================================
export const getFinancialReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => DaysInput.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const since = new Date(Date.now() - data.days * 86400_000).toISOString();
    const { data: rows, error } = await context.supabase
      .from("marketplace_orders")
      .select(
        "id, platform, gross_amount, fees_amount, shipping_amount, net_amount, status, ordered_at, customer_name, items",
      )
      .eq("user_id", context.userId)
      .gte("ordered_at", since)
      .order("ordered_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);

    let gross = 0;
    let fees = 0;
    let shipping = 0;
    let net = 0;
    for (const r of rows ?? []) {
      gross += Number(r.gross_amount ?? 0);
      fees += Number(r.fees_amount ?? 0);
      shipping += Number(r.shipping_amount ?? 0);
      net += Number(r.net_amount ?? 0);
    }
    return {
      totals: {
        gross,
        fees,
        shipping,
        net,
        margin_pct: gross > 0 ? (net / gross) * 100 : 0,
        orders: rows?.length ?? 0,
      },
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

    const series = Array.from(daily.entries()).map(([platform, m]) => ({
      platform,
      days: Array.from(m.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, gross]) => ({ date, gross: Number(gross.toFixed(2)) })),
    }));

    if (series.length === 0) {
      return { series: [], forecast: [], summary: "Sem dados de vendas suficientes para gerar previsão." };
    }

    const prompt = `Você é um analista de previsão de demanda para e-commerce brasileiro.
Analise a série diária de faturamento bruto por marketplace abaixo (últimos ${data.historyDays} dias)
e gere uma previsão para os próximos ${data.forecastDays} dias.

DADOS:
${JSON.stringify(series).slice(0, 12000)}

Responda APENAS com JSON válido no formato:
{
  "forecast": [
    { "platform": "shopify", "next_period_gross": 12345.67, "trend": "alta|baixa|estavel", "confidence": 0.85, "insight": "texto curto" }
  ],
  "summary": "resumo executivo em 1-2 frases"
}`;

    const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: "google/gemini-3-flash-preview",
        messages: [{ role: "user", content: prompt }],
        response_format: { type: "json_object" },
      }),
    });

    if (resp.status === 429) throw new Error("Limite de uso da IA atingido. Tente novamente em alguns minutos.");
    if (resp.status === 402) throw new Error("Créditos de IA esgotados. Adicione créditos ao workspace.");
    if (!resp.ok) throw new Error(`IA retornou ${resp.status}: ${await resp.text()}`);

    const json = await resp.json();
    const content = json?.choices?.[0]?.message?.content ?? "{}";
    let parsed: any = {};
    try {
      parsed = JSON.parse(content);
    } catch {
      parsed = { forecast: [], summary: "IA retornou resposta em formato inesperado." };
    }
    return {
      series,
      forecast: Array.isArray(parsed.forecast) ? parsed.forecast : [],
      summary: String(parsed.summary ?? ""),
    };
  });
