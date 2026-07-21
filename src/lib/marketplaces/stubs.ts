/**
 * Stubs tipados para plataformas ainda não implementadas de ponta-a-ponta.
 * `validate` faz apenas checagem de presença dos campos obrigatórios;
 * `fetchOrders`/`fetchProducts` retornam array vazio e não quebram a UI.
 * A Fase 4 do roadmap substitui esses stubs pelo OAuth + client real.
 */
import type { MarketplaceAdapter, MarketplacePlatform } from "./types";

function makeStub(
  platform: MarketplacePlatform,
  requiredFields: readonly string[],
  label: string,
): MarketplaceAdapter {
  return {
    platform,
    async validate(credentials) {
      const missing = requiredFields.filter((f) => !credentials[f]?.trim());
      if (missing.length > 0) {
        return { ok: false, error: `Campos ausentes: ${missing.join(", ")}` };
      }
      return {
        ok: true,
        account: `${label} (credenciais salvas — sync completo disponível na Fase 4)`,
      };
    },
    async listChannels() {
      return [{ id: "default", name: `${label} — canal padrão` }];
    },
    async fetchOrders() {
      return [];
    },
    async fetchProducts() {
      return [];
    },
  };
}

export const shopifyAdapter = makeStub("shopify", ["shop_domain", "access_token"], "Shopify");
export const nuvemshopAdapter = makeStub("nuvemshop", ["store_id", "access_token"], "Nuvemshop");
export const hotmartAdapter = makeStub("hotmart", ["client_id", "client_secret", "basic_token"], "Hotmart");
export const kiwifyAdapter = makeStub("kiwify", ["account_id", "api_token"], "Kiwify");
export const eduzzAdapter = makeStub("eduzz", ["publisher_id", "api_key"], "Eduzz");
export const mercadolivreAdapter = makeStub("mercadolivre", ["seller_id", "access_token"], "Mercado Livre");
export const shopeeAdapter = makeStub("shopee", ["shop_id", "partner_id", "partner_key"], "Shopee");
