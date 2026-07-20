
-- telemetry delivery log
CREATE TABLE public.telemetry_delivery_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL CHECK (provider IN ('sentry','logtail')),
  ok BOOLEAN NOT NULL,
  attempts INT NOT NULL DEFAULT 1,
  last_status INT,
  last_error TEXT,
  event_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.telemetry_delivery_log TO authenticated;
GRANT ALL ON public.telemetry_delivery_log TO service_role;
ALTER TABLE public.telemetry_delivery_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins read telemetry_delivery_log" ON public.telemetry_delivery_log
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(),'admin'));
CREATE INDEX telemetry_delivery_log_provider_created_idx
  ON public.telemetry_delivery_log (provider, created_at DESC);

-- backfill history
CREATE TABLE public.backfill_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('success','failure','partial')),
  events_count INT NOT NULL DEFAULT 0,
  duration_ms INT NOT NULL DEFAULT 0,
  window_from TIMESTAMPTZ,
  window_to TIMESTAMPTZ,
  error TEXT,
  actor_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.backfill_history TO authenticated;
GRANT ALL ON public.backfill_history TO service_role;
ALTER TABLE public.backfill_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins read backfill_history" ON public.backfill_history
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(),'admin'));
CREATE POLICY "admins insert backfill_history" ON public.backfill_history
  FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(),'admin'));
CREATE INDEX backfill_history_created_idx ON public.backfill_history (created_at DESC);

-- lgpd cleanup runs
CREATE TABLE public.lgpd_cleanup_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scanned INT NOT NULL DEFAULT 0,
  removed INT NOT NULL DEFAULT 0,
  expired_ids UUID[] NOT NULL DEFAULT '{}',
  ok BOOLEAN NOT NULL DEFAULT true,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.lgpd_cleanup_runs TO authenticated;
GRANT ALL ON public.lgpd_cleanup_runs TO service_role;
ALTER TABLE public.lgpd_cleanup_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins read lgpd_cleanup_runs" ON public.lgpd_cleanup_runs
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(),'admin'));
CREATE INDEX lgpd_cleanup_runs_created_idx ON public.lgpd_cleanup_runs (created_at DESC);

-- webhook event reprocess attempts
CREATE TABLE public.webhook_event_reprocess_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID REFERENCES public.webhook_events(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  correlation_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('success','duplicated','failed','not_found')),
  http_status INT,
  error TEXT,
  duration_ms INT,
  actor_email TEXT,
  actor_user_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.webhook_event_reprocess_attempts TO authenticated;
GRANT ALL ON public.webhook_event_reprocess_attempts TO service_role;
ALTER TABLE public.webhook_event_reprocess_attempts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins read wera" ON public.webhook_event_reprocess_attempts
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(),'admin'));
CREATE POLICY "admins insert wera" ON public.webhook_event_reprocess_attempts
  FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(),'admin'));
CREATE INDEX wera_created_idx ON public.webhook_event_reprocess_attempts (created_at DESC);
CREATE INDEX wera_event_idx ON public.webhook_event_reprocess_attempts (event_id);
