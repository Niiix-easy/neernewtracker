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
- **Racional:** `public.pixel_events` intencionalmente não expõe policy de INSERT para `authenticated`/`anon`. Toda escrita passa por server function usando `supabaseAdmin` (service role) após validação server-side em `/api/public/pixel`. Postura fail-closed correta.
- **Responsável:** RLS em `public.pixel_events` (apenas SELECT admin), server function `src/lib/pixel-events.functions.ts`, rota pública `src/routes/api/public/pixel.ts`.

### `realtime_admin_only_tables_exposure_review`
- **Status:** ignored (review-only)
- **Racional:** Tabelas publicadas no `supabase_realtime` (`webhook_notifications_sent`, `webhook_notification_delivery_failures`, `admin_sensitive_audit`, `admin_export_jobs`, `pixel_events`) já possuem policies de SELECT scoped a admin/owner via `public.has_role(auth.uid(), 'admin')`. O broadcast do `postgres_changes` respeita a policy de SELECT: subscribers não-admin não recebem eventos.
- **Responsável:** policies SELECT admin em cada tabela; broadcast do Realtime é filtrado pelo RLS de SELECT.

## Próximos passos automatizados

- CI: workflow `.github/workflows/security-gate.yml` falha em novos findings high/medium fora do allowlist (`.security/allowlist.json`).
- Script `scripts/security-findings-report.sh` gera versão HTML deste MD como artifact.
- Testes automatizados: `src/lib/pixel-events-rls.test.ts` e `src/lib/realtime-admin-tables-rls.test.ts` cobrem os fluxos INSERT/SELECT fail-closed.
