
CREATE TABLE IF NOT EXISTS public.webhook_settings (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  singleton BOOLEAN NOT NULL DEFAULT true,
  rate_max INTEGER NOT NULL DEFAULT 60,
  rate_window_ms INTEGER NOT NULL DEFAULT 60000,
  idempotency_ttl_ms BIGINT NOT NULL DEFAULT 86400000,
  hmac_alert_threshold INTEGER NOT NULL DEFAULT 5,
  hmac_alert_window_min INTEGER NOT NULL DEFAULT 15,
  persist_error_alert_threshold INTEGER NOT NULL DEFAULT 3,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT webhook_settings_singleton_unique UNIQUE (singleton)
);

GRANT SELECT ON public.webhook_settings TO authenticated;
GRANT ALL ON public.webhook_settings TO service_role;
ALTER TABLE public.webhook_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins read settings" ON public.webhook_settings;
CREATE POLICY "admins read settings" ON public.webhook_settings
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));

INSERT INTO public.webhook_settings (id, singleton)
  VALUES ('00000000-0000-0000-0000-000000000001', true)
  ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.webhook_events (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  kind TEXT NOT NULL,
  provider TEXT NOT NULL,
  ip TEXT,
  correlation_id TEXT,
  message TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS webhook_events_occurred_idx ON public.webhook_events (occurred_at DESC);
CREATE INDEX IF NOT EXISTS webhook_events_kind_provider_idx ON public.webhook_events (kind, provider, occurred_at DESC);
CREATE INDEX IF NOT EXISTS webhook_events_corr_idx ON public.webhook_events (correlation_id);

GRANT SELECT ON public.webhook_events TO authenticated;
GRANT ALL ON public.webhook_events TO service_role;
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins read events" ON public.webhook_events;
CREATE POLICY "admins read events" ON public.webhook_events
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));
