/**
 * Roteador central de adapters. Server code chama `getAdapter(platform)`
 * e recebe uma implementação com o mesmo contrato.
 */
import type { MarketplaceAdapter, MarketplacePlatform } from "./types";
import { woocommerceAdapter } from "./woocommerce";
import {
  eduzzAdapter,
  hotmartAdapter,
  kiwifyAdapter,
  mercadolivreAdapter,
  nuvemshopAdapter,
  shopeeAdapter,
  shopifyAdapter,
} from "./stubs";

const registry: Record<MarketplacePlatform, MarketplaceAdapter> = {
  woocommerce: woocommerceAdapter,
  shopify: shopifyAdapter,
  nuvemshop: nuvemshopAdapter,
  hotmart: hotmartAdapter,
  kiwify: kiwifyAdapter,
  eduzz: eduzzAdapter,
  mercadolivre: mercadolivreAdapter,
  shopee: shopeeAdapter,
};

export function getAdapter(platform: MarketplacePlatform): MarketplaceAdapter {
  const a = registry[platform];
  if (!a) throw new Error(`Adapter não suportado: ${platform}`);
  return a;
}

export type { MarketplaceAdapter, MarketplacePlatform } from "./types";
