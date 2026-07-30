/**
 * Contrato comum a todos os adapters de marketplace.
 *
 * Cada plataforma (Shopify, WooCommerce, ML, Nuvemshop, Hotmart, Kiwify,
 * Eduzz, Shopee) implementa esta interface. O `sync` roda através do
 * roteador em `./index.ts` para que a UI e o cron não precisem saber de
 * detalhes de cada API.
 */

export type MarketplacePlatform =
  | "shopify"
  | "woocommerce"
  | "nuvemshop"
  | "hotmart"
  | "kiwify"
  | "eduzz"
  | "mercadolivre"
  | "shopee"
  | "amazon";

export interface NormalizedOrder {
  external_id: string;
  channel_id?: string | null;
  status: string;
  customer_name?: string | null;
  customer_email?: string | null;
  currency?: string | null;
  gross_amount: number;
  fees_amount: number;
  shipping_amount: number;
  items: Array<{ sku?: string; title: string; qty: number; price: number }>;
  ordered_at?: string | null;
  raw?: unknown;
}

export interface NormalizedProduct {
  external_id: string;
  sku?: string | null;
  title: string;
  price: number;
  stock: number;
  status: string;
  image_url?: string | null;
  raw?: unknown;
}

export interface ValidationResult {
  ok: boolean;
  account?: string;
  error?: string;
}

export interface ChannelInfo {
  id: string;
  name: string;
}

export interface MarketplaceAdapter {
  platform: MarketplacePlatform;
  validate(credentials: Record<string, string>): Promise<ValidationResult>;
  listChannels(credentials: Record<string, string>): Promise<ChannelInfo[]>;
  fetchOrders(credentials: Record<string, string>, since?: Date): Promise<NormalizedOrder[]>;
  fetchProducts(credentials: Record<string, string>): Promise<NormalizedProduct[]>;
  verifyWebhook?(headers: Record<string, string>, rawBody: string, credentials: Record<string, string>): boolean;
}
