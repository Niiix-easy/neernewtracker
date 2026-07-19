
-- webhook_settings: singleton row (id fixo) com parâmetros configuráveis
CREATE TABLE public.webhook_settings (
  id UUID NOT NULL PRIMARY KEY DEFAULT '00000000-0000-0000-0000-000000000001',
  rate_max INTEGER NOT NULL DEFAULT 60,
  rate_window_ms INTEGER NOT NULL DEFAULT 60000,
  idempotency_ttl_ms BIGINT NOT NULL DEFAULT 86400000,
  hmac_alert_threshold INTEGER NOT NULL DEFAULT 5,
  hmac_alert_window_min INTEGER NOT NULL DEFAULT 15,
  persist_error_alert_threshold INTEGER NOT NULL DEFAULT 3,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  singleton BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT webhook_settings_singleton UNIQUE (singleton)
);

GRANT SELECT ON public.webhook_settings TO authenticated;
GRANT ALL ON public.webhook_settings TO service_role;

ALTER TABLE public.webhook_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read settings" ON public.webhook_settings
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));

INSERT INTO public.webhook_settings (id) VALUES ('00000000-0000-0000-0000-000000000001')
  ON CONFLICT DO NOTHING;

-- webhook_events: séries temporais para gráficos e alertas
CREATE TABLE public.webhook_events (
  id UUID NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  ip TEXT,
  kind TEXT NOT NULL, -- received | duplicate | rate_limited | hmac_invalid | persist_error | processed
  correlation_id TEXT,
  message TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_webhook_events_occurred_at ON public.webhook_events (occurred_at DESC);
CREATE INDEX idx_webhook_events_provider_kind ON public.webhook_events (provider, kind, occurred_at DESC);
CREATE INDEX idx_webhook_events_correlation ON public.webhook_events (correlation_id) WHERE correlation_id IS NOT NULL;

GRANT SELECT ON public.webhook_events TO authenticated;
GRANT ALL ON public.webhook_events TO service_role;

ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read events" ON public.webhook_events
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));
