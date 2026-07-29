CREATE TABLE IF NOT EXISTS public.notification_attempt_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  queue_item_id uuid,
  correlation_id text NOT NULL,
  kind text,
  attempt_no integer NOT NULL DEFAULT 1,
  outcome text NOT NULL DEFAULT 'pending',
  status_after text,
  backoff_ms integer,
  next_attempt_at timestamptz,
  error text,
  source text NOT NULL DEFAULT 'auto',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notification_attempt_log_corr_idx
  ON public.notification_attempt_log (correlation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notification_attempt_log_user_idx
  ON public.notification_attempt_log (user_id, created_at DESC);

GRANT SELECT ON public.notification_attempt_log TO authenticated;
GRANT ALL ON public.notification_attempt_log TO service_role;
ALTER TABLE public.notification_attempt_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "own attempts readable" ON public.notification_attempt_log;
CREATE POLICY "own attempts readable" ON public.notification_attempt_log
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "service manages attempts" ON public.notification_attempt_log;
CREATE POLICY "service manages attempts" ON public.notification_attempt_log
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.notification_alert_thresholds (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  pending_threshold integer NOT NULL DEFAULT 50,
  failed_threshold integer NOT NULL DEFAULT 10,
  cooldown_minutes integer NOT NULL DEFAULT 60,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

GRANT SELECT ON public.notification_alert_thresholds TO authenticated;
GRANT ALL ON public.notification_alert_thresholds TO service_role;
ALTER TABLE public.notification_alert_thresholds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins read thresholds" ON public.notification_alert_thresholds;
CREATE POLICY "admins read thresholds" ON public.notification_alert_thresholds
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "service manages thresholds" ON public.notification_alert_thresholds;
CREATE POLICY "service manages thresholds" ON public.notification_alert_thresholds
  FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.notification_alert_thresholds (id) VALUES (true)
  ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.notification_threshold_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  metric text NOT NULL,
  observed integer NOT NULL,
  threshold integer NOT NULL,
  correlation_id text NOT NULL,
  recipients integer NOT NULL DEFAULT 0,
  deep_link text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notification_threshold_alerts_created_idx
  ON public.notification_threshold_alerts (created_at DESC);

GRANT SELECT ON public.notification_threshold_alerts TO authenticated;
GRANT ALL ON public.notification_threshold_alerts TO service_role;
ALTER TABLE public.notification_threshold_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins read threshold alerts" ON public.notification_threshold_alerts;
CREATE POLICY "admins read threshold alerts" ON public.notification_threshold_alerts
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "service manages threshold alerts" ON public.notification_threshold_alerts;
CREATE POLICY "service manages threshold alerts" ON public.notification_threshold_alerts
  FOR ALL TO service_role USING (true) WITH CHECK (true);