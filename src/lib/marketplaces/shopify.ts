import { makeMarketplaceStubAdapter } from "./stubs";

export const shopifyAdapter = makeMarketplaceStubAdapter("shopify", ["shop_domain", "access_token"], "Shopify");