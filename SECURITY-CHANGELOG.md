# Security Changelog

## 2026-07-25 — Fix: `marketplace_products_public_role_scope` + `pixel_events_no_insert_policy_review`

**Internal IDs:** `marketplace_products_public_role_scope`, `pixel_events_no_insert_policy_review`
**Status:** ✅ Fixed

### Motivo
- `marketplace_products` (e `marketplace_sync_runs`, `marketplace_orders`, `marketplace_webhook_events`) tinham policies com role `public`/`anon` no escopo, ampliando desnecessariamente a superfície de leitura.
- `pixel_events` não tinha policy explícita de INSERT/UPDATE/DELETE — a ausência abria janela para regressões que introduzissem gravação por `authenticated`/`anon`.

### Correção aplicada
- Policies das tabelas marketplace restritas a `TO authenticated` (leitura por membros de conta); escrita continua exclusiva ao `service_role` nos jobs de sync.
- `pixel_events` ganhou policies `pixel_events_deny_client_*` (INSERT/UPDATE/DELETE) para `authenticated` e `anon` com `USING/WITH CHECK (false)`. Ingest legítimo passa por `/api/public/pixel` (service_role, server-side).

### Regressão travada
- `src/lib/security-regression.test.ts` valida via psql: sem policies `public/anon` nas tabelas marketplace, sem grants de escrita para `anon`; e nenhuma policy permissiva de escrita para `anon/authenticated` em `pixel_events`.
- CI job `security-diff-scan` bloqueia PRs que reintroduzam finding HIGH fora do allowlist.

### Testes E2E
- `e2e/pixel-events-write-denied.spec.ts` — INSERT direto falha como `anon` e como `authenticated` (não-admin).
- `e2e/marketplace-writes-restricted.spec.ts` — INSERT direto em `marketplace_products` e `marketplace_sync_runs` falha para `anon` e `authenticated`.

---



## 2026-07-24 — Fix: `app_settings_authenticated_read_all`

**Internal ID:** `app_settings_authenticated_read_all`
**Severidade:** warn (`OVERLY_PERMISSIVE_POLICY`)
**Status:** ✅ Fixed

### Motivo
A tabela `public.app_settings` tinha uma policy de SELECT com `USING (true)` restrita apenas a `authenticated`, permitindo que qualquer usuário logado (não só admins) lesse todo par chave/valor de configuração — inclusive chaves internas como `offline_cache_config` e futuros toggles operacionais.

### Correção aplicada
```sql
DROP POLICY IF EXISTS "app_settings readable by authenticated" ON public.app_settings;
CREATE POLICY "app_settings readable by admins"
ON public.app_settings FOR SELECT
TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role));
```

### Impacto
- Somente admins conseguem ler `app_settings` via Data API.
- Escrita continua restrita a admins (policy `app_settings admin write`, inalterada).
- `getGlobalAiEnabled` server fn continua funcional para não-admins: RLS filtra as linhas, e o helper cai no default (`enabled=true`) via `coerceEnabled(null)`.
- `use-ai-enabled` (hook) segue funcionando pois consome o server fn, não faz select direto.

### Instrumentação adicional
- `getGlobalAiEnabled` agora registra acessos autorizados em `admin_sensitive_audit` com action=`app_settings_read`, incluindo `actor_id` (user_id) e timestamp em `details`/`created_at`. Visível em `/admin/audit-sensitive` filtrando por essa ação.
- `runAuditedExport` registra bloqueios de rate-limit em `admin_sensitive_audit` com action=`export_rate_limit_blocked`, permitindo cruzar `correlation_id` bloqueado + retry_after.

### Testes E2E
- `e2e/admin-app-settings-rls.spec.ts` — valida acesso via Data API para admin (200/linha) e não-admin (0 linhas / 403).
- `e2e/admin-audit-export-rate-limit-audit-trail.spec.ts` — valida que o bloqueio gera evento com o `correlation_id` bloqueado.

---

# Addendum — WARNs aceitos (linter Supabase)

Data: 2026-07-23

Os 3 WARNs remanescentes do `supabase--linter` são **comportamento intencional** e ficam documentados aqui + em `.security/allowlist.json` (com data de revisão trimestral).

## WARN 1-2 — `0014_extension_in_public`
Extensões `pg_trgm` e `pgcrypto` residem no schema `public`.

- **Por quê ficam:** múltiplas tabelas usam GIN indexes em `pg_trgm` e RPCs chamam `gen_random_uuid()`/`digest()` sem qualificação de schema. Mover exige rebuild de índices e reescrita de migrations históricas. Risco operacional > benefício de segurança (extensões não expõem dados por si mesmas).
- **Compensações:** todas as tabelas têm RLS + GRANTs explícitos; nenhuma função exposta depende de features privilegiadas dessas extensões.
- **Revisão:** trimestral (`reviewBy` em allowlist).

## WARN 3 — `0029_authenticated_security_definer_function_executable`
Funções `public.has_role`, `public.has_account_role`, `public.is_account_member`, `public.has_active_subscription` são `SECURITY DEFINER` e executáveis por `authenticated`.

- **Por quê ficam:** são chamadas dentro de policies RLS via `auth.uid()`. Trocar para `SECURITY INVOKER` faz o próprio SELECT em `user_roles`/`account_members` bater na RLS e retornar `false` para tudo — quebra o app inteiro. Revogar `EXECUTE` de `authenticated` produz o mesmo efeito.
- **Escopo controlado:** cada função aceita `_user_id` e retorna apenas boolean; um chamador não obtém a lista de roles de outros usuários — só consegue perguntar "esse UUID tem esse papel?".
- **Compensações:** search_path fixo em `public`, corpo `stable`, nenhuma escrita, sem dados sensíveis no retorno.
- **Revisão:** trimestral (`reviewBy` em allowlist).

## Automação
- `.github/workflows/security-diff-scan.yml` gera `security-scan-diff.json` (baseline vs current) e sobe `security-scan.json` + allowlist como artifacts do workflow em toda PR — ver aba **Actions → Security Diff Scan → Artifacts**.
- Findings fora do allowlist com severidade `high` continuam quebrando o build.
