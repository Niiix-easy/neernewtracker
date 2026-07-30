ALTER TABLE public.campaign_rollup_alerts
  ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz,
  ADD COLUMN IF NOT EXISTS acknowledged_by uuid,
  ADD COLUMN IF NOT EXISTS ack_note text,
  ADD COLUMN IF NOT EXISTS scope_source text,
  ADD COLUMN IF NOT EXISTS scope_campaign text,
  ADD COLUMN IF NOT EXISTS notified_at timestamptz,
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.rollup_retry_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_kind text NOT NULL,
  job_ref text,
  alert_id uuid,
  attempt_no integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'pending',
  outcome text,
  error text,
  backoff_ms integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  actor_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rollup_retry_attempts_kind_idx ON public.rollup_retry_attempts (job_kind, created_at DESC);
CREATE INDEX IF NOT EXISTS rollup_retry_attempts_ref_idx ON public.rollup_retry_attempts (job_ref, attempt_no);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rollup_retry_attempts TO authenticated;
GRANT ALL ON public.rollup_retry_attempts TO service_role;
ALTER TABLE public.rollup_retry_attempts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rra_admin_select" ON public.rollup_retry_attempts FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "rra_admin_write" ON public.rollup_retry_attempts FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TABLE IF NOT EXISTS public.rollup_notify_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enabled boolean NOT NULL DEFAULT true,
  slack_webhook_url text,
  webhook_url text,
  internal_enabled boolean NOT NULL DEFAULT true,
  cooldown_minutes integer NOT NULL DEFAULT 60,
  admin_base_url text,
  max_retries integer NOT NULL DEFAULT 3,
  base_backoff_seconds integer NOT NULL DEFAULT 60,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rollup_notify_settings TO authenticated;
GRANT ALL ON public.rollup_notify_settings TO service_role;
ALTER TABLE public.rollup_notify_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rns_admin_select" ON public.rollup_notify_settings FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "rns_admin_write" ON public.rollup_notify_settings FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TABLE IF NOT EXISTS public.rollup_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id uuid,
  kind text NOT NULL,
  channel text NOT NULL,
  status text NOT NULL DEFAULT 'sent',
  detail text,
  requeue_link text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rollup_notifications_created_idx ON public.rollup_notifications (created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rollup_notifications TO authenticated;
GRANT ALL ON public.rollup_notifications TO service_role;
ALTER TABLE public.rollup_notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rnl_admin_select" ON public.rollup_notifications FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "rnl_admin_write" ON public.rollup_notifications FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TABLE IF NOT EXISTS public.campaign_reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL DEFAULT 'cron',
  status text NOT NULL DEFAULT 'success',
  days integer NOT NULL DEFAULT 14,
  rows_total integer NOT NULL DEFAULT 0,
  ok_count integer NOT NULL DEFAULT 0,
  warn_count integer NOT NULL DEFAULT 0,
  critical_count integer NOT NULL DEFAULT 0,
  worst_drift_pct numeric NOT NULL DEFAULT 0,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaign_recon_runs_created_idx ON public.campaign_reconciliation_runs (created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.campaign_reconciliation_runs TO authenticated;
GRANT ALL ON public.campaign_reconciliation_runs TO service_role;
ALTER TABLE public.campaign_reconciliation_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crr_admin_select" ON public.campaign_reconciliation_runs FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "crr_admin_write" ON public.campaign_reconciliation_runs FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));