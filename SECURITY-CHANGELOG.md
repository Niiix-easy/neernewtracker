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
