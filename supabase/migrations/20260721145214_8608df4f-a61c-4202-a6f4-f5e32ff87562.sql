
-- Ampliar fiscal_config com feature flag, alertas e agendamento
ALTER TABLE public.fiscal_config
  ADD COLUMN IF NOT EXISTS nf_feature_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS failure_alert_threshold numeric(4,3) NOT NULL DEFAULT 0.20,
  ADD COLUMN IF NOT EXISTS failure_alert_min_events integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS schedule_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS schedule_interval_hours integer NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS next_run_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_scheduled_run_at timestamptz;

ALTER TABLE public.fiscal_config
  ADD CONSTRAINT fiscal_config_threshold_chk CHECK (failure_alert_threshold >= 0 AND failure_alert_threshold <= 1),
  ADD CONSTRAINT fiscal_config_min_events_chk CHECK (failure_alert_min_events >= 1 AND failure_alert_min_events <= 1000),
  ADD CONSTRAINT fiscal_config_interval_chk  CHECK (schedule_interval_hours >= 1 AND schedule_interval_hours <= 168);

-- Detalhes para o modal em fiscal_test_logs (request/response, delivery id, stack)
ALTER TABLE public.fiscal_test_logs
  ADD COLUMN IF NOT EXISTS request_payload jsonb,
  ADD COLUMN IF NOT EXISTS response_payload jsonb,
  ADD COLUMN IF NOT EXISTS delivery_id text,
  ADD COLUMN IF NOT EXISTS stack text,
  ADD COLUMN IF NOT EXISTS job_id uuid;

-- Jobs de sincronização (background jobs com status/cancelamento)
CREATE TABLE IF NOT EXISTS public.fiscal_sync_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','canceled')),
  scheduled boolean NOT NULL DEFAULT false,
  triggered_by uuid,
  environment text NOT NULL DEFAULT 'homologacao',
  processed integer NOT NULL DEFAULT 0,
  updated integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  pending integer NOT NULL DEFAULT 0,
  elapsed_ms integer,
  detail text,
  cancel_requested boolean NOT NULL DEFAULT false,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.fiscal_sync_jobs TO authenticated;
GRANT ALL ON public.fiscal_sync_jobs TO service_role;

ALTER TABLE public.fiscal_sync_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view fiscal sync jobs"
  ON public.fiscal_sync_jobs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can insert fiscal sync jobs"
  ON public.fiscal_sync_jobs FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can update fiscal sync jobs"
  ON public.fiscal_sync_jobs FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE INDEX IF NOT EXISTS fiscal_sync_jobs_created_idx ON public.fiscal_sync_jobs (created_at DESC);
CREATE INDEX IF NOT EXISTS fiscal_sync_jobs_status_idx ON public.fiscal_sync_jobs (status);

CREATE TRIGGER fiscal_sync_jobs_touch
  BEFORE UPDATE ON public.fiscal_sync_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS fiscal_test_logs_job_idx ON public.fiscal_test_logs (job_id);
