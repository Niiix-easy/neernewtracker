
# NeerTracker → Lovable (TanStack Start + Cloud)

O código enviado tem **84 arquivos**: backend Node/Express+Prisma+Postgres e frontend React/Vite. Vamos reconstruir tudo na stack Lovable, mantendo o visual e a lógica de negócio. Este plano cobre **o que você pediu agora** (fases 1–4) e lista o restante (fases 5–6) para as próximas entregas.

## Pré-requisito bloqueante

**Habilitar Lovable Cloud** (nossa camada Supabase gerenciada). Sem ela, nenhum item pedido — auth com persistência, modelos no banco, webhooks — é possível. Ela substitui `Postgres + Prisma + JWT próprio + SMTP + cron + Storage` do backend original com uma única infra integrada. Vou pedir a ativação assim que você aprovar o plano.

## Mapa: original → Lovable

### O que é adaptado (mesma ideia, API diferente)

| Original | Substituto Lovable | Observação |
|---|---|---|
| Express routes (`backend/src/routes/*.js`) | `createServerFn` em `src/lib/*.functions.ts` | RPC tipado; auth via middleware `requireSupabaseAuth` |
| Prisma schema + migrations | Migrations SQL em `supabase/migrations/*.sql` | Mesmas entidades; ver seção "Modelo de dados" |
| JWT próprio + bcrypt em `middleware.js`/`auth.js` | Supabase Auth (email/senha + Google) | Reset de senha nativo, email verification nativo |
| `crypto.js` (AES-256-GCM p/ chaves de IA) | Mesma lógica, dentro de server function | `ENCRYPTION_KEY` vira secret gerado |
| `rateLimiters.js` | Rate limit por IP em server functions | Implementação leve com tabela `rate_limits` |
| `email.js` + `emailTemplates.js` | Lovable Email (transacional) | Configurado após auth |
| `cron.js` (jobs diários) | `pg_cron` chamando endpoint `/api/public/cron/*` | Bearer secret verificado no handler |
| Frontend React + react-router | TanStack Start com file-based routing | Mesmas páginas, mesmas queries |
| `api.js` (axios + JWT header) | `useServerFn` + TanStack Query | Bearer anexado automaticamente |
| Deploy Railway+Vercel | Lovable (edge Cloudflare Workers) | Único URL, sem CORS |

### O que é reescrito

- **Webhooks de pagamento** (Hotmart, Kiwify, Stripe, Mercado Pago): saem de Express middleware e viram rotas TSS em `src/routes/api/public/webhooks/*.ts` (bypass de auth por prefixo `/api/public/*`), com validação de assinatura + idempotência (fase 2).
- **Pixel de tracking** (`public/neertracker-pixel.js`): mesma lógica, servido de `/public/neertracker-pixel.js`, mas os endpoints `/api/track/*` viram rotas TSS públicas com validação por `apiKey` do projeto.
- **Assistente de IA** (10 provedores): o roteador `aiProviders.js` é reimplementado como server function; **o provedor default passa a ser o Lovable AI Gateway** (Gemini/GPT via `LOVABLE_API_KEY`, sem chave do usuário), mantendo o suporte a chaves BYO criptografadas para os 10 provedores originais.
- **Billing próprio (Stripe)**: mantém Stripe, mas com fluxo de checkout via server function + webhook em `/api/public/webhooks/billing`.

### O que é descartado

- `docker-compose.yml`, `railway.json`, `vercel.json`, `.github/workflows/backend-tests.yml` — Lovable cuida do deploy.
- `db.js` (Prisma client bootstrap), `server.js` (Express bootstrap), `vitest.config.js` — infra substituída.

---

## Estrutura inicial de rotas (fase 1)

```text
src/routes/
├── __root.tsx                    # shell + head padrão + Outlet
├── index.tsx                     # landing pública (home marketing)
├── auth.tsx                      # login + cadastro + "esqueci senha" (público)
├── auth.reset.tsx                # /auth/reset — nova senha via link do email
├── _authenticated/
│   ├── route.tsx                 # gate gerenciado pela integração (ssr:false)
│   ├── resumo.tsx                # dashboard principal (métricas, ROAS)
│   ├── campanhas.tsx             # tabela de campanhas
│   ├── eventos.tsx               # log de webhooks
│   ├── despesas.tsx
│   ├── taxas.tsx
│   ├── integracoes.tsx           # status de conexões de ads
│   ├── notificacoes.tsx
│   ├── webhooks.tsx              # gerenciar segredos de webhook
│   ├── assistente.tsx            # chat de IA + aba "uso de tokens"
│   ├── assinatura.tsx            # billing do próprio NeerTracker
│   ├── configuracoes.tsx         # perfil, API key, modelo de atribuição
│   └── admin.tsx                 # só role=admin
└── api/public/
    ├── track.click.ts            # POST — pixel registra clique
    ├── track.conversion.ts       # POST — pixel registra conversão manual
    ├── webhooks.hotmart.$apiKey.ts
    ├── webhooks.kiwify.$apiKey.ts
    ├── webhooks.stripe.$apiKey.ts
    ├── webhooks.mercadopago.$apiKey.ts
    ├── webhooks.billing.ts       # Stripe billing da plataforma
    └── cron.daily.ts             # notificações diárias 8h/12h/18h/23h
```

Layout autenticado: sidebar esquerda com navegação + header com nome do projeto e menu do usuário (mesmo shape do `App.jsx` original).

---

## Modelo de dados (fase 3)

Todas as tabelas do `schema.prisma` original portadas para Postgres com RLS. Adaptações:

- **`User` → `auth.users` (Supabase)** + tabela `public.profiles(id, name, created_at)` com trigger `on_auth_user_created`. Campos de verificação/reset descartados (Supabase Auth nativo).
- **Roles**: `role` sai do profile e vira tabela separada `user_roles(user_id, role)` com enum `app_role('admin','user')` e função `has_role()` SECURITY DEFINER — evita recursão em RLS e escalonamento de privilégio.
- Demais tabelas mantidas 1:1 com nomes snake_case:
  - `projects` (apiKey, attribution_model, monthly_token_limit, plan, stripe_customer_id, stripe_subscription_id, subscription_status, current_period_end, owner_id)
  - `campaigns`, `clicks`, `conversions`
  - `expenses`, `fees`
  - `ad_connections` (unique projectId+platform)
  - `notification_settings` (1:1 com project)
  - `ai_providers` (encrypted_key, unique projectId+provider)
  - `ai_conversations` (input_tokens, output_tokens, total_tokens)
  - `webhook_logs` (auditoria)
  - `webhook_secrets` (encrypted_secret + encrypted_secondary p/ MP)
  - `adsense_settings` (singleton global)
- **Nova tabela `webhook_events(id, provider, external_event_id, project_id, processed_at)`** com `UNIQUE(provider, external_event_id)` — chave de idempotência (ver fase 2).
- **RLS**: toda tabela `projects`-scoped tem policy `owner_id = auth.uid()` (ou via join). `webhook_secrets` e `ai_providers` bloqueiam SELECT do campo cifrado no client — leitura só via server function. `user_roles` e `webhook_events` são server-only.
- **GRANTs**: `authenticated` em todas as tabelas do usuário; `anon` só onde policy explícita permite (nenhuma neste app). `service_role` em todas.

---

## Autenticação (fase 4)

- **Login/cadastro**: página `/auth` com email+senha e botão Google (via broker Lovable). Após signup → email de verificação nativo → redirect pra `/resumo`.
- **Reset de senha**: `supabase.auth.resetPasswordForEmail` → email com link para `/auth/reset` → `supabase.auth.updateUser({password})`.
- **Persistência**: sessão em `localStorage` (Supabase Auth). Server functions validam bearer via `requireSupabaseAuth`.
- **Onboarding**: trigger cria `profile` + cria automaticamente um `project` default para o novo usuário (equivalente ao seed do original).
- **Sign-in state**: header do layout autenticado reflete sessão; sign-out limpa cache do Query, encerra sessão, redireciona pra `/auth` com `replace`.
- **Proteção**: subtree `_authenticated/` gated pelo layout gerenciado. Rota `admin.tsx` faz check adicional via `has_role('admin')` em server function.

---

## Webhooks com assinatura + idempotência (fase 2)

Todos em `/api/public/webhooks/*` (bypassa auth de publicação). Cada handler segue este contrato:

1. **Ler body cru** (`await request.text()`) — assinaturas exigem bytes originais, não JSON reparseado.
2. **Buscar segredo cifrado** em `webhook_secrets` do projeto (via `apiKey` na URL), descriptografar in-memory com `ENCRYPTION_KEY`.
3. **Validar assinatura** com `timingSafeEqual`:
   - **Stripe**: `stripe.webhooks.constructEvent(body, sig, secret)` (lib oficial).
   - **Hotmart**: HMAC-SHA256 do body com `x-hotmart-hottok`.
   - **Kiwify**: HMAC-SHA1 (padrão deles).
   - **Mercado Pago**: HMAC-SHA256 sobre manifest `id:X;request-id:Y;ts:Z` + refetch do pagamento via Access Token secundário.
   - Falha → `401`, log em `webhook_logs` com `status='erro'`.
4. **Extrair `external_event_id`** (`event.id` no Stripe, `transaction` no Hotmart, `order_id` na Kiwify, `data.id` na MP).
5. **Idempotência**: `INSERT INTO webhook_events(provider, external_event_id, project_id) ON CONFLICT DO NOTHING RETURNING id`. Se não retornou linha → evento já processado → responde `200 { duplicate: true }` sem repetir efeitos.
6. **Processar em transação**: atribuir conversão via `attribution.js` (last_click/first_click), inserir em `conversions`, atualizar `webhook_logs status='ok'`. Se falhar, `DELETE FROM webhook_events` e retorna `500` (provedor faz retry).
7. **Sempre responder 200 rápido** em duplicatas ou erros permanentes de payload (evita retry infinito); só 5xx em erro transitório.

Todos os handlers usam `supabaseAdmin` (carregado dentro do handler com `await import`) porque a chamada é anônima do ponto de vista do RLS mas confiável após validação de assinatura.

---

## Fases não incluídas nesta entrega

- **Fase 5** — Páginas frontend restantes (Campanhas, Despesas, Taxas, Integrações, Notificações, Assistente de IA, Assinatura, Admin, Configurações) + componentes de dashboard (RevenueChart, RoasTicker, MetricCard, TokenUsageChart, CampaignsTable) + tracking pixel público.
- **Fase 6** — Assistente de IA (roteador de 10 provedores + Lovable AI Gateway como default), controle mensal de tokens, cron de notificações diárias, billing Stripe da plataforma, painel admin com AdSense.

## Detalhes técnicos

- **Stack**: TanStack Start v1 + React 19 + Vite 7 + Tailwind v4 (já configurado). Toolchain do template.
- **UI**: shadcn/ui (new-york) já instalado; vou usar componentes existentes + Recharts pros gráficos (mesma lib do original).
- **Estilo**: preservar visual do `frontend/src/styles.css` original (~1000 linhas). Vou mapear tokens de cor pra CSS vars em `src/styles.css` e adaptar classes utilitárias pra Tailwind v4.
- **Secrets**: `ENCRYPTION_KEY` (32 bytes hex, gerado), `STRIPE_SECRET_KEY` (billing), `LOVABLE_API_KEY` (IA default, criado auto). Segredos por webhook (Hotmart/Kiwify/etc.) ficam no banco cifrados por projeto — não são env vars da plataforma.
- **Sem introduzir libs Node-only** no runtime Worker: sem `bcrypt` (Supabase Auth cuida), sem `node-cron` (usa `pg_cron`), sem `nodemailer` (usa Lovable Email).

## Escopo desta entrega (assim que aprovar)

1. Habilitar Lovable Cloud.
2. Criar migração inicial com todo o modelo de dados + RLS + GRANTs + trigger de profile/projeto default (fase 3).
3. Criar rotas base (`__root`, `index`, `auth`, `auth.reset`, layout `_authenticated` gerenciado, placeholders vazios pras páginas internas) e sidebar (fase 1).
4. Fluxo de auth completo com email/senha + Google + reset (fase 4).
5. Rotas de webhook (Hotmart, Kiwify, Stripe, Mercado Pago, billing) com assinatura + idempotência + auditoria (fase 2).
6. Sem UI das páginas internas ainda — só shell e navegação. As telas de dados vêm na fase 5.

Aprovando, começo pela ativação do Cloud e sigo a ordem acima.
