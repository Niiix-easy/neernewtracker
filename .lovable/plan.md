## Escopo (baseado nas respostas)

Free plan: janela de datas + motivo, controlado no admin.
Trilha offline: reutilizar `export_audit_log` com novos status.
Cache: IndexedDB no navegador.
Webhook conclusão: `alert_destinations` existente.

---

## 1. Planos: só pago, free sob janela comemorativa

- Nova tabela `promotional_free_windows` (admin-only): `id, plan_slug, starts_at, ends_at, reason, active, created_by`. Grants + RLS: SELECT público (anon+authenticated) apenas quando `active AND now() BETWEEN starts_at AND ends_at`; INSERT/UPDATE/DELETE só admin via `has_role`.
- Migração de dados: marcar planos free existentes em `subscription_plans` como `is_active=false` (ou remover do listing público). `listPublicPlans` passa a filtrar `price_cents > 0` **exceto** quando existe janela ativa que reintroduz o slug free.
- `/planos`: mostra só planos pagos por padrão; se houver janela ativa, exibe card free com badge do `reason` + contagem regressiva até `ends_at`.
- Nova rota admin `/admin/planos-promocionais`: CRUD de janelas com datepicker (shadcn), lista com status (agendada/ativa/expirada), auditoria em `admin_sensitive_audit`.

## 2. Edição de assinaturas no admin (verificação)

- `/admin/assinaturas` já existe e cobre cancel/reativar/trocar plano. Adicionar:
  - Coluna "Fonte" (assinatura paga vs concedida por janela free).
  - Ação "Estender manualmente" (+N dias em `current_period_end`, sem Stripe) para casos de campanha.
  - Melhorar filtro por `environment` (sandbox/live) e por plano.

## 3. Trilha de auditoria de download offline

- Extensão de `export_audit_log`: novos valores no enum/CHECK de `status`: `offline_started`, `offline_resumed`, `offline_canceled`, `offline_completed`, `offline_failed`. Novas colunas: `pages_delivered INT`, `pages_expected INT`, `resumed_from_offset INT`, `phase TEXT`.
- Client `runAuditedExport` + `admin.export-history` emitem eventos a cada transição (não só no fim).
- Novo painel `/admin/offline-downloads` com filtros (usuário, correlation_id, status, formato, datas), timeline por correlation_id agrupando eventos, e link "Ver trilha completa" abrindo drawer com JSON.

## 4. Cache persistente IndexedDB por correlation_id + offset

- Novo `src/lib/offline-export-cache.ts`: wrapper de IndexedDB (`idb-keyval`).
- Chave: `${correlationId}::${offset}` → payload da página (linhas normalizadas + hash parcial).
- Assinatura de filtros (`filterSignature`) armazenada junto para invalidar cache se filtros mudarem.
- Ao retomar: percorre offsets já cacheados antes de bater no servidor; hidrata `resumeRef` e pula direto para próxima página faltante.
- TTL 7 dias + purge manual via botão "Limpar cache offline" no painel.

## 5. Manifesto separado `.manifest.json`

- Cada export (CSV/JSON/XLSX) passa a gerar **dois blobs**:
  1. Arquivo de dados (sem metadados embutidos).
  2. `<nome>.manifest.json` com: filtros, `total_expected`, `total_delivered`, `sha256_data`, `sha256_manifest`, `generated_at`, `correlation_id`, `schema_version`, `resumed_from`.
- Download entrega ambos (ZIP quando o usuário pedir, senão dois downloads sequenciais).
- XLSX mantém aba `manifest` interna **e** manifesto externo para paridade entre formatos.

## 6. Validação automática de link compartilhável

- URL compartilhável ganha campo `sig` = SHA-256 truncado do estado (filtros + `generated_at` do snapshot original).
- Ao reabrir: refaz consulta com filtros da URL, recomputa `sha256_data` do primeiro chunk, e compara com `sig`.
- Se diverge: modal "O conjunto mudou desde que este link foi criado" com opções (a) baixar mesmo assim registrando `sha_mismatch` em auditoria, (b) cancelar. Se confere: libera download normal.

## 7. Webhook de conclusão via alert_destinations

- `alert_destinations` (Slack/webhook genérico) ganha nova categoria `offline_download` selecionável.
- Ao completar/falhar/cancelar background export, dispara payload:
  ```
  { event, correlation_id, user_email, format, status,
    rows, sha256, filters, duration_ms, admin_url }
  ```
- Configuração em `/admin/offline-downloads` → tab "Notificações": escolher destinos ativos e severidade mínima.
- Reuso do sender atual de alertas Slack (mesma infra de retry/dry-run).

---

## Arquivos afetados

**Migrações**
- `promotional_free_windows` (tabela + grants + RLS + trigger updated_at)
- `export_audit_log`: novos status + colunas
- `alert_destinations`: nova categoria/coluna filtro

**Backend (`.functions.ts`)**
- `subscription-plans.functions.ts`: filtro por janela ativa
- `promotional-windows.functions.ts` (novo): CRUD admin
- `export-audit.functions.ts`: eventos offline + query agrupada por correlation_id
- `offline-download-webhook.functions.ts` (novo): dispatch para alert_destinations

**Frontend**
- `src/routes/planos.tsx`: badge janela ativa
- `src/routes/_authenticated/admin.planos-promocionais.tsx` (novo)
- `src/routes/_authenticated/admin.offline-downloads.tsx` (novo)
- `src/routes/_authenticated/admin.export-history.tsx`: usar cache + manifesto separado + validação de link + emissão de eventos
- `src/routes/_authenticated/admin.assinaturas.tsx`: coluna fonte + ação estender

**Libs**
- `src/lib/offline-export-cache.ts` (novo, IndexedDB via `idb-keyval`)
- `src/lib/export-audit-client.ts`: emitir eventos de transição
- `src/lib/manifest-signing.ts` (novo): SHA-256 + assinatura de link

**Testes E2E**
- `e2e/admin-planos-promocionais.spec.ts`
- `e2e/offline-download-audit-trail.spec.ts`
- `e2e/offline-download-cache-resume.spec.ts`
- `e2e/offline-download-manifest-separate.spec.ts`
- `e2e/offline-download-link-validation.spec.ts`
- `e2e/offline-download-webhook.spec.ts`

---

## Dependências

- `idb-keyval` (leve, ~600b) — cache IndexedDB
- Reuso: `jspdf`, `xlsx`, `jszip`, `@supabase/supabase-js` (já instalados)

## Riscos e mitigações

- **Cache stale**: filterSignature + TTL 7 dias + purge manual.
- **Race entre janelas free**: única janela ativa por `plan_slug` (constraint `EXCLUDE USING gist` com tstzrange).
- **Webhook loop**: dedupe por `correlation_id + event` em `alert_destinations` sender.
- **Migração planos**: janela de manutenção curta; usuários com free ativo não são cancelados (só o listing muda).

Se aprovado, implemento tudo em sequência: migrações → backend → frontend → e2e.