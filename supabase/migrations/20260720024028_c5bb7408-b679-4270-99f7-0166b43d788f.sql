
-- Adiciona políticas de escrita para service_role nas tabelas de webhooks.
-- O handler roda com service_role e bypassa RLS, mas políticas explícitas
-- documentam a intenção e evitam confusão dos scanners.

CREATE POLICY "service_role writes idempotency"
  ON public.webhook_idempotency FOR ALL
  TO service_role
  USING (true) WITH CHECK (true);

CREATE POLICY "service_role writes events"
  ON public.webhook_events FOR ALL
  TO service_role
  USING (true) WITH CHECK (true);

CREATE POLICY "service_role writes rate_limits"
  ON public.webhook_rate_limits FOR ALL
  TO service_role
  USING (true) WITH CHECK (true);

-- Tabela para registrar eventos de autorização (falhas de RLS, acessos negados)
CREATE TABLE IF NOT EXISTS public.authz_events (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id UUID,
  actor_email TEXT,
  route TEXT NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('denied','error','ok')),
  reason TEXT,
  ip TEXT,
  user_agent TEXT,
  details JSONB
);

GRANT SELECT ON public.authz_events TO authenticated;
GRANT ALL ON public.authz_events TO service_role;

ALTER TABLE public.authz_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read authz_events"
  ON public.authz_events FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "service_role writes authz_events"
  ON public.authz_events FOR ALL
  TO service_role
  USING (true) WITH CHECK (true);

CREATE INDEX IF NOT EXISTS authz_events_at_idx ON public.authz_events (at DESC);
CREATE INDEX IF NOT EXISTS authz_events_outcome_idx ON public.authz_events (outcome);

-- Configurações de destinos de alerta por integração
CREATE TABLE IF NOT EXISTS public.alert_destinations (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  integration_key TEXT NOT NULL UNIQUE,
  slack_webhook_url TEXT,
  email_to TEXT,
  min_severity TEXT NOT NULL DEFAULT 'warn' CHECK (min_severity IN ('info','warn','error','critical')),
  cooldown_minutes INT NOT NULL DEFAULT 15 CHECK (cooldown_minutes BETWEEN 0 AND 1440),
  enabled BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.alert_destinations TO authenticated;
GRANT ALL ON public.alert_destinations TO service_role;

ALTER TABLE public.alert_destinations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins manage alert_destinations"
  ON public.alert_destinations FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
