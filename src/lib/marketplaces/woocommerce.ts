/**
 * Adapter WooCommerce — implementação completa via connector gateway
 * Lovable (usa `LOVABLE_API_KEY` + `WOOCOMMERCE_API_KEY` já provisionados
 * quando o connector está linkado). Caso o gateway não esteja disponível
 * usa o par consumer_key/consumer_secret informado pelo usuário via HTTP
 * Basic diretamente contra `site_url`.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { MarketplaceAdapter, NormalizedOrder, NormalizedProduct } from "./types";

const GATEWAY_URL = "https://connector-gateway.lovable.dev/woocommerce";

function directHeaders(consumerKey: string, consumerSecret: string) {
  const b64 = Buffer.from(`${consumerKey}:${consumerSecret}`).toString("base64");
  return { Authorization: `Basic ${b64}` };
}

async function wooFetch(path: string, credentials: Record<string, string>): Promise<Response> {
  const useGateway = !!process.env.LOVABLE_API_KEY && !!process.env.WOOCOMMERCE_API_KEY;
  if (useGateway) {
    return fetch(`${GATEWAY_URL}${path}`, {
      headers: {
        Authorization: `Bearer ${process.env.LOVABLE_API_KEY}`,
        "X-Connection-Api-Key": process.env.WOOCOMMERCE_API_KEY!,
      },
    });
  }
  const site = (credentials.site_url ?? "").replace(/\/$/, "");
  if (!site) throw new Error("site_url ausente");
  return fetch(`${site}/wp-json/wc/v3${path}`, {
    headers: directHeaders(credentials.consumer_key ?? "", credentials.consumer_secret ?? ""),
  });
}

export const woocommerceAdapter: MarketplaceAdapter = {
  platform: "woocommerce",

  async validate(credentials) {
    try {
      const res = await wooFetch("/system_status?_fields=environment", credentials);
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const body = (await res.json()) as { environment?: { site_url?: string; version?: string } };
      return { ok: true, account: body.environment?.site_url ?? "WooCommerce" };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  },

  async listChannels(_credentials) {
    // WooCommerce single-store → um canal virtual
    return [{ id: "default", name: "Loja principal" }];
  },

  async fetchOrders(credentials, since) {
    const params = new URLSearchParams({ per_page: "100", orderby: "date", order: "desc" });
    if (since) params.set("after", since.toISOString());
    const res = await wooFetch(`/orders?${params}`, credentials);
    if (!res.ok) throw new Error(`WooCommerce orders HTTP ${res.status}`);
    const rows = (await res.json()) as Array<{
      id: number;
      status: string;
      currency: string;
      total: string;
      shipping_total: string;
      date_created_gmt: string;
      billing?: { first_name?: string; last_name?: string; email?: string };
      line_items?: Array<{ sku?: string; name: string; quantity: number; total: string }>;
      fee_lines?: Array<{ total: string }>;
    }>;
    return rows.map<NormalizedOrder>((r) => {
      const fees = (r.fee_lines ?? []).reduce((s, f) => s + Number(f.total ?? 0), 0);
      return {
        external_id: String(r.id),
        status: r.status,
        currency: r.currency,
        gross_amount: Number(r.total ?? 0),
        fees_amount: fees,
        shipping_amount: Number(r.shipping_total ?? 0),
        customer_name: [r.billing?.first_name, r.billing?.last_name].filter(Boolean).join(" ") || null,
        customer_email: r.billing?.email ?? null,
        items: (r.line_items ?? []).map((li) => ({
          sku: li.sku ?? undefined,
          title: li.name,
          qty: li.quantity,
          price: Number(li.total ?? 0),
        })),
        ordered_at: r.date_created_gmt ? `${r.date_created_gmt}Z` : null,
        raw: r,
      };
    });
  },

  async fetchProducts(credentials) {
    const res = await wooFetch("/products?per_page=100", credentials);
    if (!res.ok) throw new Error(`WooCommerce products HTTP ${res.status}`);
    const rows = (await res.json()) as Array<{
      id: number;
      name: string;
      sku?: string;
      price: string;
      stock_quantity?: number | null;
      status: string;
      images?: Array<{ src?: string }>;
    }>;
    return rows.map<NormalizedProduct>((r) => ({
      external_id: String(r.id),
      sku: r.sku ?? null,
      title: r.name,
      price: Number(r.price ?? 0),
      stock: Number(r.stock_quantity ?? 0),
      status: r.status,
      image_url: r.images?.[0]?.src ?? null,
      raw: r,
    }));
  },

  verifyWebhook(headers, rawBody, credentials) {
    const sig = headers["x-wc-webhook-signature"] ?? headers["X-WC-Webhook-Signature"];
    const secret = credentials.webhook_secret ?? credentials.consumer_secret;
    if (!sig || !secret) return false;
    const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
    try {
      const a = Buffer.from(sig);
      const b = Buffer.from(expected);
      return a.length === b.length && timingSafeEqual(a, b);
    } catch {
      return false;
    }
  },
};
