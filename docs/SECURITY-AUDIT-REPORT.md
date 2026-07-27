# Relatório de Auditoria de Segurança

Data: 2026-07-27 · Escopo: correções aplicadas aos findings do scan e controles adicionados.

## Resumo

| internal_id | Status | Controle aplicado |
| --- | --- | --- |
| `SUPA_anon_security_definer_function_executable` | Corrigido | EXECUTE revogado de `anon`/`public` nas funções SECURITY DEFINER de referral |
| `pixel_events_realtime_no_select_policy` | Corrigido | `anon` sem privilégios; SELECT apenas para `authenticated` sob RLS de admin |
| `referral_invites_no_public_select_gap` | Corrigido | Tabela isolada: sem grants para `anon`/`authenticated`; acesso só via `service_role` |
| `marketplace_channel_mappings_no_service_role_write_check` | Corrigido | Todos os privilégios revogados de `anon`; escrita apenas por `service_role` |

## Evidências

### 1. `SUPA_anon_security_definer_function_executable`

```sql
REVOKE EXECUTE ON FUNCTION public.referral_invite_status(text) FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.referral_code_exists(text)  FROM anon, public;
GRANT  EXECUTE ON FUNCTION public.referral_invite_status(text) TO service_role;
GRANT  EXECUTE ON FUNCTION public.referral_code_exists(text)  TO service_role;
```

Verificação automatizada — `src/lib/acl-anon.test.ts`:

```ts
has_function_privilege('anon', p.oid, 'EXECUTE') === false
has_function_privilege('public', p.oid, 'EXECUTE') === false
```

A validação de convite passou a rodar no servidor com `supabaseAdmin`
(`src/lib/referrals.functions.ts`), nunca no cliente anônimo.

### 2. `pixel_events_realtime_no_select_policy`

```sql
REVOKE ALL ON public.pixel_events FROM anon;
GRANT SELECT ON public.pixel_events TO authenticated;   -- filtrado pela RLS de admin
GRANT ALL    ON public.pixel_events TO service_role;
```

Verificação: nenhuma policy de `SELECT` com role `anon`/`public`, e pelo menos
uma policy `SELECT`/`ALL` presente (tabela está na publicação `supabase_realtime`).

### 3. `referral_invites_no_public_select_gap`

```sql
REVOKE ALL ON public.referral_invites FROM anon, authenticated;
GRANT  ALL ON public.referral_invites TO service_role;
ALTER TABLE public.referral_invites ENABLE ROW LEVEL SECURITY;
-- policy única: service_role
```

Tokens de convite deixam de ser legíveis por qualquer cliente; a checagem de
validade acontece apenas em server functions.

### 4. `marketplace_channel_mappings_no_service_role_write_check`

```sql
REVOKE ALL ON public.marketplace_channel_mappings FROM anon;
```

Regressão travada em `src/lib/marketplace-channel-mappings-rls.test.ts`.

## Controles novos desta rodada

- **Acesso por convite de afiliado**: link válido por **15 minutos** e acesso do
  convidado **somente leitura** por 15 minutos. Escrita bloqueada no servidor por
  `assertWriteAccess` (`src/lib/access.server.ts`) e sinalizada na UI pelo
  `ReadOnlyBanner`. Nenhuma integração pode ser criada, alterada ou removida.
- **Notificações exclusivamente internas**: `public.app_notification_queue` com
  RLS por dono, deduplicação por `(user_id, kind, correlation_id)`, até 5
  tentativas e backoff exponencial (30s → 30min). Nenhum provedor de e-mail é
  chamado em qualquer operação da aplicação.
- **Gate de CI**: `.github/workflows/security-findings-gate.yml` reprova o build
  quando surgirem tabelas sem RLS, tabelas sem policy, funções SECURITY DEFINER
  executáveis por `anon` ou tabelas em realtime sem policy de SELECT.

## Testes de segurança

| Arquivo | Cobertura |
| --- | --- |
| `src/lib/acl-anon.test.ts` | ACL anônima em funções internas, `referral_invites`, `pixel_events`, fila de notificações |
| `src/lib/security-regression.test.ts` | Findings corrigidos anteriormente |
| `src/lib/marketplace-channel-mappings-rls.test.ts` | GRANTs e RLS do mapeamento de canais |
| `src/lib/access.test.ts` | Janela de 15 minutos e modo somente leitura |
| `src/lib/notification-queue.test.ts` | Remetente, assunto, conteúdo, correlation id, retries |
