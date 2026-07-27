-- marketplace_channel_mappings: fail-closed nos GRANTs.
-- Todo acesso do app acontece via usuários autenticados (RLS por user_id/admin)
-- ou via service_role em rotinas internas de sincronização. anon não precisa
-- de nenhum privilégio — remover evita escrita a nível de GRANT caso uma policy
-- permissiva seja introduzida acidentalmente no futuro.
REVOKE ALL ON public.marketplace_channel_mappings FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_channel_mappings TO authenticated;
GRANT ALL ON public.marketplace_channel_mappings TO service_role;