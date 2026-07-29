ALTER TABLE public.export_checkpoints
  ADD COLUMN IF NOT EXISTS cancel_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS canceled_at timestamptz,
  ADD COLUMN IF NOT EXISTS canceled_by uuid;

GRANT UPDATE ON public.export_checkpoints TO authenticated;

DROP POLICY IF EXISTS "export_checkpoints_update_own_or_admin" ON public.export_checkpoints;
CREATE POLICY "export_checkpoints_update_own_or_admin"
  ON public.export_checkpoints FOR UPDATE TO authenticated
  USING ((user_id = auth.uid()) OR public.has_role(auth.uid(), 'admin'))
  WITH CHECK ((user_id = auth.uid()) OR public.has_role(auth.uid(), 'admin'));

CREATE TABLE IF NOT EXISTS public.export_resume_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  actor_email text,
  export_key text NOT NULL,
  jti text,
  checkpoint_id uuid,
  cursor_created_at timestamptz,
  cursor_id uuid,
  cursor_table text,
  resumed_rows integer NOT NULL DEFAULT 0,
  resumed_bytes bigint NOT NULL DEFAULT 0,
  rows_added integer NOT NULL DEFAULT 0,
  bytes_added bigint NOT NULL DEFAULT 0,
  reason text NOT NULL DEFAULT 'manual_resume',
  previous_status text,
  outcome text,
  correlation_ids text[] NOT NULL DEFAULT '{}',
  format text NOT NULL DEFAULT 'csv',
  client_ip text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.export_resume_audit TO authenticated;
GRANT ALL ON public.export_resume_audit TO service_role;
ALTER TABLE public.export_resume_audit ENABLE ROW LEVEL SECURITY;

CREATE POLICY "export_resume_audit_select_own_or_admin"
  ON public.export_resume_audit FOR SELECT TO authenticated
  USING ((user_id = auth.uid()) OR public.has_role(auth.uid(), 'admin'));

CREATE INDEX IF NOT EXISTS idx_export_resume_audit_user_created
  ON public.export_resume_audit (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_export_resume_audit_key
  ON public.export_resume_audit (export_key, created_at DESC);

CREATE TRIGGER export_resume_audit_set_updated_at
  BEFORE UPDATE ON public.export_resume_audit
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.export_alert_thresholds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  truncated_pct numeric NOT NULL DEFAULT 25,
  rate_limited_pct numeric NOT NULL DEFAULT 20,
  streaming_failures integer NOT NULL DEFAULT 3,
  window_minutes integer NOT NULL DEFAULT 60,
  min_volume integer NOT NULL DEFAULT 5,
  cooldown_minutes integer NOT NULL DEFAULT 30,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.export_alert_thresholds TO authenticated;
GRANT ALL ON public.export_alert_thresholds TO service_role;
ALTER TABLE public.export_alert_thresholds ENABLE ROW LEVEL SECURITY;

CREATE POLICY "export_alert_thresholds_admin_all"
  ON public.export_alert_thresholds FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER export_alert_thresholds_set_updated_at
  BEFORE UPDATE ON public.export_alert_thresholds
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.export_alert_thresholds (truncated_pct, rate_limited_pct, streaming_failures)
SELECT 25, 20, 3
WHERE NOT EXISTS (SELECT 1 FROM public.export_alert_thresholds);

CREATE TABLE IF NOT EXISTS public.export_failure_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  metric text NOT NULL,
  scope text NOT NULL DEFAULT 'global',
  profile text,
  channel text,
  severity text NOT NULL DEFAULT 'warn',
  observed numeric NOT NULL DEFAULT 0,
  threshold numeric NOT NULL DEFAULT 0,
  sample_size integer NOT NULL DEFAULT 0,
  window_minutes integer NOT NULL DEFAULT 60,
  correlation_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  dispatched boolean NOT NULL DEFAULT false,
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, UPDATE ON public.export_failure_alerts TO authenticated;
GRANT ALL ON public.export_failure_alerts TO service_role;
ALTER TABLE public.export_failure_alerts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "export_failure_alerts_admin_select"
  ON public.export_failure_alerts FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "export_failure_alerts_admin_update"
  ON public.export_failure_alerts FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE INDEX IF NOT EXISTS idx_export_failure_alerts_metric_created
  ON public.export_failure_alerts (metric, created_at DESC);

CREATE TRIGGER export_failure_alerts_set_updated_at
  BEFORE UPDATE ON public.export_failure_alerts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();