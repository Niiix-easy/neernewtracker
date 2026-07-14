# Plano de implementação

Escopo focado no que você pediu, respeitando a arquitetura mock atual (sem Cloud). Divido em 4 entregas + a verificação end-to-end no final.

## 1. Modal de detalhes da auditoria
- Nova coluna "Detalhes" na tabela `/admin/auditoria` com botão que abre um `Dialog` (shadcn).
- Modal mostra: quando, ação, admin responsável (nome/email/id), usuário afetado (nome/email/id), mudança `before → after` formatada, JSON bruto do evento e **histórico do usuário afetado** (todas as entradas de auditoria daquele `targetId` em ordem cronológica).
- Sem request/response HTTP reais (não temos backend persistente); em vez disso mostro o payload completo do evento — quando o Cloud entrar, o mesmo modal recebe request/response da tabela.

## 2. Painel de tentativas de reprocessamento (webhooks)
- Novo store `reprocess-attempts` em memória por worker: guarda `{id, provider, failedId, status: success|failed|duplicated, error?, at, durationMs, idempotencyKey}`.
- `processWebhook` (fluxo reprocess) grava o resultado.
- Endpoint admin `GET /api/public/webhooks/$provider?view=reprocess` devolve a lista por provider.
- Nova seção na tela `/webhooks`: tabela agrupada por provider com status (badge sucesso/falha/duplicata), timestamp, duração e botão **"Tentar novamente"** que respeita idempotência (reusa o mesmo `idempotencyKey` da falha original — duplicatas viram status `duplicated`).

## 3. Testes admin (integração)
- `src/lib/admin-auth.server.test.ts`: valida `requireAdmin` para 401 sem credencial, 403 assinatura inválida, 403 token expirado, 200 bearer válido, 200 shared token válido, 403 shared token errado.
- `src/routes/api/public/webhooks/$provider.test.ts`: chama os handlers exportados diretamente e valida:
  - `GET` sem token → 401
  - `GET` com `x-admin-token` errado → 403
  - `GET` com bearer expirado → 403
  - `GET` com bearer válido → 200 + payload
  - `POST ?action=reprocess` sem token → 401
  - `POST ?action=reprocess` com token válido mas `id` ausente → 400
  - `POST` ingestão (sem action) → não exige admin (permanece público)
- Adiciono também um teste rápido para `/api/admin/users` e `/api/admin/audit` cobrindo 401/403/200.
- E2E "de verdade" (Playwright) fica fora — o projeto não tem infra E2E configurada; os testes acima são de integração via vitest (mesma stack já usada, 19 testes passando).

## 4. Export CSV configurável na auditoria
- Substituo o botão "Exportar CSV" por um `Dialog` com:
  - Input **nome do arquivo** (default `auditoria_YYYY-MM-DD.csv`).
  - Checklist de **colunas** (todas marcadas por padrão): Quando, Ação, Admin, Admin email, Alvo, Alvo email, Antes, Depois, IDs.
  - Toggle **"Exportar só a página atual"** vs **"Todas as páginas filtradas"** (default: todas filtradas).
  - Indicador do total de linhas que serão exportadas.
- Mantém o `toCsvStream` já existente (chunked, memória controlada).

## 5. Verificação end-to-end
Ao final, faço uma passada linha-a-linha via leitura de código e checagens automáticas:
- `bunx tsgo` (typecheck) + `bunx vitest run` (suíte completa incluindo os novos testes).
- Confiro rotas registradas em `routeTree.gen.ts`.
- Fluxos manuais documentados no chat: login/logout usuário, login/logout admin, navegação do painel admin (usuários, auditoria, webhooks), envio de webhook válido/inválido/duplicado/replay, reprocessamento com idempotência, export CSV com filtros.
- Reporto qualquer inconsistência encontrada (não conserto fora de escopo sem confirmar).

## Detalhes técnicos
- Sem mudanças em `src/lib/mock-auth.tsx`, `require-role`, nem no fluxo de sessão — o guard admin server-side já está pronto.
- Modal usa `Dialog` de `@/components/ui/dialog` (já instalado).
- Store de reprocessamentos vive junto de `webhook-store.ts` para reaproveitar o padrão sliding-window/limites.
- Nenhum arquivo `.server.ts` novo é importado do cliente — respeita a guarda de bundle.

Confirma esse plano? Assim que aprovar eu implemento em uma única passagem.
