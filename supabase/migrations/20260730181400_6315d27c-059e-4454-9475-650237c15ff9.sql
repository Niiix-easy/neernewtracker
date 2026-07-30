-- 1) Credenciais de marketplace: leitura completa apenas para o dono
DROP POLICY IF EXISTS "own connections select" ON public.marketplace_connections;
CREATE POLICY "own connections select"
  ON public.marketplace_connections
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Visão sem credenciais para uso administrativo/operacional
CREATE OR REPLACE VIEW public.marketplace_connections_admin
WITH (security_invoker = false) AS
  SELECT
    c.id,
    c.user_id,
    c.platform,
    c.account_label,
    c.status,
    c.last_sync_at,
    c.error_message,
    c.auto_sync_paused,
    c.auto_sync_paused_at,
    c.auto_sync_paused_reason,
    c.auto_sync_paused_by,
    c.created_at,
    c.updated_at
  FROM public.marketplace_connections c
  WHERE auth.uid() = c.user_id OR public.has_role(auth.uid(), 'admin');

GRANT SELECT ON public.marketplace_connections_admin TO authenticated;

-- 2) Histórico dos testes de conexão (sem credenciais)
CREATE TABLE IF NOT EXISTS public.marketplace_connection_tests (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  connection_id UUID NOT NULL REFERENCES public.marketplace_connections(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  platform TEXT NOT NULL,
  account_label TEXT,
  ok BOOLEAN NOT NULL DEFAULT false,
  summary TEXT NOT NULL DEFAULT '',
  checks JSONB NOT NULL DEFAULT '[]'::jsonb,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  finished_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mct_connection ON public.marketplace_connection_tests(connection_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mct_user ON public.marketplace_connection_tests(user_id, created_at DESC);

GRANT SELECT, INSERT, DELETE ON public.marketplace_connection_tests TO authenticated;
GRANT ALL ON public.marketplace_connection_tests TO service_role;

ALTER TABLE public.marketplace_connection_tests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own connection tests select"
  ON public.marketplace_connection_tests FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "own connection tests insert"
  ON public.marketplace_connection_tests FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "own connection tests delete"
  ON public.marketplace_connection_tests FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 3) Controles de idempotência das ações em lote de SLA
CREATE TABLE IF NOT EXISTS public.sla_bulk_claims (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL,
  action TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  ids_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',
  result JSONB,
  window_seconds INTEGER NOT NULL DEFAULT 120,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  finished_at TIMESTAMP WITH TIME ZONE,
  UNIQUE (user_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_sbc_user_created ON public.sla_bulk_claims(user_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.sla_bulk_claims TO authenticated;
GRANT ALL ON public.sla_bulk_claims TO service_role;

ALTER TABLE public.sla_bulk_claims ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own sla bulk claims select"
  ON public.sla_bulk_claims FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "own sla bulk claims insert"
  ON public.sla_bulk_claims FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "own sla bulk claims update"
  ON public.sla_bulk_claims FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);