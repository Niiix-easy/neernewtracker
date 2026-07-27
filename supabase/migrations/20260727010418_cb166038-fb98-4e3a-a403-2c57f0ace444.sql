-- Fail-closed: anon não precisa de nenhum acesso a estas tabelas.
-- Escritas de pixel_events acontecem via service_role (endpoint público /api/public/pixel).
-- Leituras/escritas de marketplace acontecem via usuários autenticados (RLS por conta).
REVOKE ALL ON public.pixel_events FROM anon;
REVOKE ALL ON public.marketplace_products FROM anon;
REVOKE ALL ON public.marketplace_orders FROM anon;
REVOKE ALL ON public.marketplace_sync_runs FROM anon;
REVOKE ALL ON public.marketplace_webhook_events FROM anon;

-- anon/authenticated também não devem poder escrever em pixel_events.
REVOKE INSERT, UPDATE, DELETE ON public.pixel_events FROM authenticated;

GRANT ALL ON public.pixel_events TO service_role;
GRANT ALL ON public.marketplace_products TO service_role;
GRANT ALL ON public.marketplace_orders TO service_role;
GRANT ALL ON public.marketplace_sync_runs TO service_role;
GRANT ALL ON public.marketplace_webhook_events TO service_role;

-- As policies explícitas de "deny" em pixel_events são redundantes (RLS já nega
-- por padrão) e confundem os scanners estáticos; removidas.
DROP POLICY IF EXISTS "pixel_events_deny_client_insert" ON public.pixel_events;
DROP POLICY IF EXISTS "pixel_events_deny_client_update" ON public.pixel_events;
DROP POLICY IF EXISTS "pixel_events_deny_client_delete" ON public.pixel_events;