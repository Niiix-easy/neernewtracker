# NerTracker — Relatório de descobertas de segurança

Última atualização: 2026-07-23

Cada entrada abaixo lista `internal_id`, status atual (fixed/ignored/open), racional e o caminho (policy/RLS/código) responsável pelo comportamento fail-closed. Este relatório é co-mantido pelo agente Lovable e por administradores; alterações devem passar por revisão em PR.

## Convenções

- **fixed** — corrigido em migration/código; recomenda-se re-scan antes de fechar a issue.
- **ignored** — revisado, sem ação necessária (comportamento intencional / não aplicável).
- **open** — pendente de correção.

## Findings

### `pixel_events_no_insert_policy`

- **Status:** ignored (review-only)
- **Racional:** `public.pixel_events` intencionalmente não expõe policy de INSERT para `anon`/`authenticated`. Toda escrita passa por server route pública (`/api/public/pixel`) que valida payload server-side e escreve via `supabaseAdmin` (service role) — postura fail-closed correta.
- **Policies responsáveis (SELECT admin-only):**
  - `admins read pixel_events` — `supabase/migrations/20260722215334_06ee159e-8531-4505-aef5-2c305598b715.sql`
    ```sql
    create policy "admins read pixel_events"
      on public.pixel_events for select
      to authenticated
      using (public.has_role(auth.uid(), 'admin'));
    ```
- **Code paths:**
  - Escrita: `src/lib/pixel-events.functions.ts` (validação + `supabaseAdmin`)
  - Rota pública: `src/routes/api/public/pixel.ts`
  - Função de autorização: `public.has_role(_user_id uuid, _role app_role)` (SECURITY DEFINER)

### `realtime_admin_only_tables_exposure_review`

- **Status:** ignored (review-only)
- **Racional:** Tabelas publicadas no `supabase_realtime` já possuem policy SELECT scoped a admin via `public.has_role(auth.uid(), 'admin')`. O broadcast do `postgres_changes` respeita RLS de SELECT: subscribers sem role admin não recebem eventos, mesmo que se inscrevam no canal.
- **Policies responsáveis por tabela:**

  #### `public.webhook_notifications_sent`
  - `admins read notifications sent` — `supabase/migrations/20260719231436_d61b87be-feb5-47b0-8188-5e513011acd1.sql:130`
    ```sql
    CREATE POLICY "admins read notifications sent"
      ON public.webhook_notifications_sent FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
    ```

  #### `public.webhook_notification_delivery_failures`
  - `Admins can view delivery failures` — `supabase/migrations/20260720001259_ba94aad7-0886-4b07-9e60-55d19821e068.sql:51`
    ```sql
    CREATE POLICY "Admins can view delivery failures"
      ON public.webhook_notification_delivery_failures FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
    ```

  #### `public.admin_sensitive_audit`
  - `Admins can read sensitive audit` (SELECT) — `supabase/migrations/20260720160440_fdd71baf-e313-4c8f-b2eb-f0b68b843aed.sql:22`
  - `Admins can insert sensitive audit` (INSERT) — mesma migration, linha 27
  - `Admins can delete sensitive audit` (DELETE) — mesma migration, linha 32
    ```sql
    CREATE POLICY "Admins can read sensitive audit"
      ON public.admin_sensitive_audit FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
    ```
  - Trigger auditoria: `public.audit_lgpd_requests_change()` grava mudanças em `admin_sensitive_audit`.

  #### `public.admin_export_jobs`
  - `admin_export_jobs_admin_select` (SELECT) — `supabase/migrations/20260722024917_349d6a31-62c3-4cf7-9dfe-d540bd6b853b.sql:31`
  - `admin_export_jobs_admin_insert` (INSERT) — linha 36
  - `admin_export_jobs_admin_update` (UPDATE) — linha 41
  - `admin_export_jobs_admin_delete` (DELETE) — linha 47
    ```sql
    CREATE POLICY "admin_export_jobs_admin_select"
      ON public.admin_export_jobs FOR SELECT
      TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
    ```

  #### `public.pixel_events`
  - `admins read pixel_events` — ver finding anterior.

- **Função central de autorização:** `public.has_role(_user_id uuid, _role app_role)` é `STABLE SECURITY DEFINER` com `search_path = public`, evitando recursão RLS e permitindo checagem consistente do papel do caller no broadcast do Realtime.

## Testes automatizados que sustentam este relatório

- `src/lib/pixel-events-rls.test.ts` — garante ausência de INSERT anon/authenticated em `pixel_events` e a presença dos IDs no allowlist.
- `src/lib/admin-tables-rls.test.ts` — varredura estática em migrations validando RLS habilitado, ausência de `TO anon` e `USING (true)`, e presença de `has_role(auth.uid(), 'admin')` em cada policy relevante das 5 tabelas.
- `src/lib/api-catalog-cache.test.ts` — cobre invalidação do cache de histórico em trocas de filtro/rota/gravação.
- `e2e/api-catalog-cache-invalidation.spec.ts` — valida que PDF/CSV/PNG/SVG refletem o filtro corrente após invalidação.

## Próximos passos automatizados

- CI: workflow `.github/workflows/security-gate.yml` falha em novos findings high/medium fora do allowlist (`.security/allowlist.json`).
- Script `scripts/security-findings-report.sh` gera versão HTML deste MD como artifact.
