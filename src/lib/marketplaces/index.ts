/**
 * Roteador central de adapters. Server code chama `getAdapter(platform)`
 * e recebe uma implementação com o mesmo contrato.
 */
import type { MarketplaceAdapter, MarketplacePlatform } from "./types";
import { woocommerceAdapter } from "./woocommerce";
import { shopifyAdapter } from "./shopify";
import { nuvemshopAdapter } from "./nuvemshop";
import { hotmartAdapter } from "./hotmart";
import { kiwifyAdapter } from "./kiwify";
import { eduzzAdapter } from "./eduzz";
import { mercadolivreAdapter } from "./mercadolivre";
import { shopeeAdapter } from "./shopee";
import { amazonAdapter } from "./amazon";

const registry: Record<MarketplacePlatform, MarketplaceAdapter> = {
  woocommerce: woocommerceAdapter,
  shopify: shopifyAdapter,
  nuvemshop: nuvemshopAdapter,
  hotmart: hotmartAdapter,
  kiwify: kiwifyAdapter,
  eduzz: eduzzAdapter,
  mercadolivre: mercadolivreAdapter,
  shopee: shopeeAdapter,
  amazon: amazonAdapter,
};

export function getAdapter(platform: MarketplacePlatform): MarketplaceAdapter {
  const a = registry[platform];
  if (!a) throw new Error(`Adapter não suportado: ${platform}`);
  return a;
}

export type { MarketplaceAdapter, MarketplacePlatform } from "./types";
