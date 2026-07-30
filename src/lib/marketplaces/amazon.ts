/**
 * MÓDULO INDEPENDENTE — Adapter Amazon (SP-API / Selling Partner API).
 *
 * A Amazon exige LWA (Login with Amazon): o refresh_token da conta do
 * vendedor é trocado por um access_token de curta duração antes de qualquer
 * chamada à SP-API. Este adapter faz esse fluxo e normaliza pedidos e
 * anúncios para o contrato comum dos marketplaces.
 *
 * Credenciais esperadas (informadas pelo usuário na tela de conexões):
 *   - seller_id      → Merchant/Seller ID
 *   - marketplace_id → ex.: A2Q3Y263D00KWC (Brasil)
 *   - refresh_token  → token LWA da conta do vendedor
 *   - client_id      → LWA client id do app
 *   - client_secret  → LWA client secret do app
 *   - region         → na | eu | fe (opcional, padrão "na")
 */
import type {
  ChannelInfo,
  MarketplaceAdapter,
  NormalizedOrder,
  NormalizedProduct,
  ValidationResult,
} from "./types";

const REQUIRED = ["seller_id", "marketplace_id", "refresh_token", "client_id", "client_secret"] as const;

export const AMAZON_ENDPOINTS: Record<string, string> = {
  na: "https://sellingpartnerapi-na.amazon.com",
  eu: "https://sellingpartnerapi-eu.amazon.com",
  fe: "https://sellingpartnerapi-fe.amazon.com",
};

/** Marketplace IDs mais usados, para ajudar o preenchimento na UI. */
export const AMAZON_MARKETPLACES = [
  { id: "A2Q3Y263D00KWC", label: "Brasil (amazon.com.br)", region: "na" },
  { id: "ATVPDKIKX0DER", label: "Estados Unidos (amazon.com)", region: "na" },
  { id: "A1AM78C64UM0Y8", label: "México (amazon.com.mx)", region: "na" },
  { id: "A1RKKUPIHCS9HS", label: "Espanha (amazon.es)", region: "eu" },
  { id: "A1PA6795UKMFR9", label: "Alemanha (amazon.de)", region: "eu" },
] as const;

export function missingAmazonFields(credentials: Record<string, string>): string[] {
  return REQUIRED.filter((f) => !credentials[f]?.trim());
}

export function amazonEndpoint(region?: string): string {
  return AMAZON_ENDPOINTS[(region ?? "na").toLowerCase()] ?? AMAZON_ENDPOINTS.na;
}

/** Troca o refresh_token LWA por um access_token de curta duração. */
export async function amazonAccessToken(
  credentials: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ token: string | null; error?: string }> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: credentials.refresh_token ?? "",
    client_id: credentials.client_id ?? "",
    client_secret: credentials.client_secret ?? "",
  });
  try {
    const res = await fetchImpl("https://api.amazon.com/auth/o2/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    const json = (await res.json()) as { access_token?: string; error_description?: string; error?: string };
    if (!res.ok || !json.access_token) {
      return { token: null, error: json.error_description ?? json.error ?? `HTTP ${res.status}` };
    }
    return { token: json.access_token };
  } catch (e) {
    return { token: null, error: e instanceof Error ? e.message : "Falha ao autenticar na Amazon." };
  }
}

/** Normaliza um pedido da SP-API (Orders v0) para o contrato comum. */
export function normalizeAmazonOrder(o: Record<string, any>): NormalizedOrder {
  const total = Number(o?.OrderTotal?.Amount ?? 0);
  return {
    external_id: String(o?.AmazonOrderId ?? ""),
    channel_id: String(o?.MarketplaceId ?? "") || null,
    status: String(o?.OrderStatus ?? "unknown").toLowerCase(),
    customer_name: o?.BuyerInfo?.BuyerName ?? null,
    customer_email: o?.BuyerInfo?.BuyerEmail ?? null,
    currency: o?.OrderTotal?.CurrencyCode ?? null,
    gross_amount: Number.isFinite(total) ? total : 0,
    fees_amount: 0,
    shipping_amount: 0,
    items: [],
    ordered_at: o?.PurchaseDate ?? null,
    raw: o,
  };
}

/** Normaliza um item de inventário (FBA Inventory / Listings) . */
export function normalizeAmazonProduct(p: Record<string, any>): NormalizedProduct {
  return {
    external_id: String(p?.asin ?? p?.sellerSku ?? ""),
    sku: p?.sellerSku ?? null,
    title: String(p?.productName ?? p?.sellerSku ?? "Anúncio Amazon"),
    price: Number(p?.price ?? 0) || 0,
    stock: Number(p?.totalQuantity ?? p?.inventoryDetails?.fulfillableQuantity ?? 0) || 0,
    status: String(p?.condition ?? "active").toLowerCase(),
    image_url: null,
    raw: p,
  };
}

async function spApiGet(
  credentials: Record<string, string>,
  path: string,
  params: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ json: any | null; error?: string }> {
  const { token, error } = await amazonAccessToken(credentials, fetchImpl);
  if (!token) return { json: null, error };
  const url = new URL(path, amazonEndpoint(credentials.region));
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    const res = await fetchImpl(url.toString(), {
      headers: { "x-amz-access-token": token, accept: "application/json" },
    });
    const json = await res.json();
    if (!res.ok) {
      const msg = json?.errors?.[0]?.message ?? `HTTP ${res.status}`;
      return { json: null, error: msg };
    }
    return { json };
  } catch (e) {
    return { json: null, error: e instanceof Error ? e.message : "Falha na chamada da SP-API." };
  }
}

export const amazonAdapter: MarketplaceAdapter = {
  platform: "amazon",

  async validate(credentials): Promise<ValidationResult> {
    const missing = missingAmazonFields(credentials);
    if (missing.length > 0) return { ok: false, error: `Campos ausentes: ${missing.join(", ")}` };
    const { token, error } = await amazonAccessToken(credentials);
    if (!token) return { ok: false, error: error ?? "Não foi possível autenticar na Amazon." };
    return { ok: true, account: `Amazon ${credentials.seller_id} (${credentials.marketplace_id})` };
  },

  async listChannels(credentials): Promise<ChannelInfo[]> {
    const known = AMAZON_MARKETPLACES.find((m) => m.id === credentials.marketplace_id);
    return [{ id: credentials.marketplace_id ?? "default", name: known?.label ?? "Marketplace Amazon" }];
  },

  async fetchOrders(credentials, since): Promise<NormalizedOrder[]> {
    const createdAfter = (since ?? new Date(Date.now() - 7 * 86_400_000)).toISOString();
    const { json } = await spApiGet(credentials, "/orders/v0/orders", {
      MarketplaceIds: credentials.marketplace_id ?? "",
      CreatedAfter: createdAfter,
    });
    const orders = json?.payload?.Orders ?? [];
    return Array.isArray(orders) ? orders.map(normalizeAmazonOrder) : [];
  },

  async fetchProducts(credentials): Promise<NormalizedProduct[]> {
    const { json } = await spApiGet(credentials, "/fba/inventory/v1/summaries", {
      granularityType: "Marketplace",
      granularityId: credentials.marketplace_id ?? "",
      marketplaceIds: credentials.marketplace_id ?? "",
      details: "true",
    });
    const items = json?.payload?.inventorySummaries ?? [];
    return Array.isArray(items) ? items.map(normalizeAmazonProduct) : [];
  },
};
