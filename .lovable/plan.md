
# Roadmap de Integração Multi-Marketplace

Você marcou **todos** os blocos e **todas** as 4 plataformas + ERP. Isso é ~200h de trabalho real (OAuth de cada marketplace tem particularidades, NF-e exige contrato SEFAZ/provedor). Vou dividir em 4 fases entregáveis. **Esta rodada = Fase 1 completa e funcional.** As demais fases você aprova uma a uma.

---

## Fase 1 — Fundação de Sync (ESTA RODADA)

Infraestrutura reutilizável por todas as plataformas + primeira integração ponta-a-ponta.

### Backend (migração Supabase)
- `marketplace_orders` — pedidos normalizados (external_id, platform, connection_id, valor bruto, taxas, frete, lucro líquido, status, criado_em, produtos JSONB).
- `marketplace_products` — catálogo unificado (SKU, título, estoque, preço, plataforma).
- `marketplace_sync_runs` — histórico de sync por conexão (status, iniciado_em, itens_novos, itens_atualizados, erro).
- `marketplace_webhook_events` — log de webhooks recebidos por conexão.
- `marketplace_channel_mappings` — mapeamento loja/canal (ex: multi-store Shopify, categorias ML).
- Índices por `user_id`, `platform`, `created_at`; RLS por usuário; grants padrão.

### Server functions
- `syncMarketplaceConnection({connectionId})` — pull incremental de pedidos/produtos (roteador por platform).
- `validateMarketplaceCredentials({connectionId})` — ping ao endpoint de identidade da plataforma, retorna `{ok, shopName, error}`.
- `listChannelsForConnection({connectionId})` — busca lojas/canais disponíveis.
- `saveChannelMappings({connectionId, channels})`.
- `listSyncRuns`, `retryWebhookEvent`, `getMarketplaceMetrics` (última sync, pedidos 30d, falhas, faturamento).
- Adapters em `src/lib/marketplaces/{shopify,mercadolivre,woocommerce,hotmart,kiwify,eduzz}.ts` — Fase 1 implementa **WooCommerce completo** (já é connector Lovable = mais rápido) + stubs tipados dos outros com mensagem "em breve".

### Rotas públicas (webhooks)
- `/api/public/webhooks/marketplace/$platform` — recebe, valida assinatura (quando existe), persiste em `marketplace_webhook_events`, dispara sync incremental.

### UI
- `/marketplaces` — adiciona botão "Validar credenciais" com feedback verde/vermelho por conexão, botão "Sincronizar agora", "Mapear canais" (modal com seleção).
- `/integracoes` — refatorado como **dashboard por conexão**: última sync, pedidos importados, falhas, ações rápidas.
- `/admin/marketplace-webhooks` — nova tela admin: lista eventos por plataforma, status, botão reenviar, modal com payload.
- Sidebar: novo item "Webhooks MP" (admin).

### Cron
- `pg_cron` chamando `/api/public/hooks/marketplace-sync` a cada 15min — itera conexões ativas e roda sync incremental.

---

## Fase 2 — Dashboards e Analytics (próxima rodada, ~1 rodada)

Depende dos dados da Fase 1 populados.

- `/vendas` refatorada: **dashboard unificado** com filtros por marketplace, período, canal.
- **Comparação entre marketplaces** — gráfico de barras faturamento/margem por plataforma.
- **Ranking produtos mais vendidos** (top 20 com filtro por período/plataforma).
- **Detecção de estoque zerado** — badge vermelho + tela `/estoque-critico`.
- **Alertas de queda** — server function que compara média móvel 7d vs 30d; envia notificação in-app + Slack se cair >30%.
- **Cálculo de taxas/frete** — tabela `marketplace_fee_rules` editável no admin (% por plataforma) + coluna `net_profit` calculada.

---

## Fase 3 — Financeiro e IA (rodada 3)

- `/relatorios-financeiros` — DRE simplificado (receita, taxas, frete, ads, lucro líquido) exportável CSV/PDF.
- **Previsão de demanda com IA** via Lovable AI Gateway (`google/gemini-2.5-flash`) — analisa últimos 90d de vendas por SKU, retorna projeção 30d + nível de confiança.
- **Lucro líquido por pedido** — coluna calculada + drill-down no modal.

---

## Fase 4 — ERP Bling/Tiny + OAuth adicionais (rodada 4)

- OAuth real: **Mercado Livre** (fluxo `authorization_code`, refresh token) e **Shopify** (embedded app OAuth).
- **Integração Bling**: API v3, sync bidirecional produtos/estoque, emissão de NF-e delegada ao Bling (usuário conecta conta Bling → Bling cuida da SEFAZ).
- OAuth único por conta (armazenado criptografado em `marketplace_connections.credentials`) — refresh automático via cron.

---

## O que **NÃO** entra em nenhuma fase (fora de escopo Lovable)

- Certificado digital A1/A3 e homologação SEFAZ direta — inviável sem contrato do usuário com AC/SEFAZ. Solução real = delegar ao ERP (Bling/Tiny) ou provedor SaaS (Focus NFe).
- Apps oficiais nas lojas de app Shopify/ML — exige revisão do marketplace, contrato jurídico, política de privacidade certificada. O OAuth funciona, mas com "app privado".

---

## Detalhes técnicos da Fase 1

**Adapter pattern:**
```ts
// src/lib/marketplaces/types.ts
export interface MarketplaceAdapter {
  validate(creds: Record<string,string>): Promise<{ok:boolean; account?:string; error?:string}>;
  listChannels(creds): Promise<Array<{id:string; name:string}>>;
  fetchOrders(creds, since:Date): Promise<NormalizedOrder[]>;
  fetchProducts(creds): Promise<NormalizedProduct[]>;
  verifyWebhook?(headers, body): boolean;
}
```

**WooCommerce (Fase 1 completo):** usa connector gateway existente (`WOOCOMMERCE_API_KEY` já no projeto), endpoints `/products`, `/orders`, webhook HMAC-SHA256.

**Segurança:** credenciais em `marketplace_connections.credentials` (JSONB) — Fase 4 migra para coluna criptografada com `APP_USER_CONNECTION_KEY_SECRET`. Nesta fase permanece como está (RLS + service_role only para leitura server-side).

**RLS pattern:** todas as novas tabelas com `user_id uuid NOT NULL` + policy `auth.uid() = user_id` (admin vê tudo via `has_role`).

---

## Aprovação

Confirme para eu executar a **Fase 1** agora. As Fases 2-4 você aciona depois com "vamos para a fase 2".
