/**
 * Stubs tipados para plataformas ainda não implementadas de ponta-a-ponta.
 * `validate` faz apenas checagem de presença dos campos obrigatórios;
 * `fetchOrders`/`fetchProducts` retornam array vazio e não quebram a UI.
 * A Fase 4 do roadmap substitui esses stubs pelo OAuth + client real.
 */
import type { MarketplaceAdapter, MarketplacePlatform } from "./types";

export function makeMarketplaceStubAdapter(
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
        account: `${label} (credenciais salvas — adapter dedicado pronto para sync real)`,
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

