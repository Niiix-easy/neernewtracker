
ALTER TABLE public.marketplace_sales_alert_rules
  ADD COLUMN IF NOT EXISTS notify_email boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notify_slack boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS min_notify_interval_minutes integer NOT NULL DEFAULT 360,
  ADD COLUMN IF NOT EXISTS email_to text;

CREATE TABLE IF NOT EXISTS public.marketplace_sales_alert_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rule_id uuid NOT NULL REFERENCES public.marketplace_sales_alert_rules(id) ON DELETE CASCADE,
  platform text NOT NULL,
  connection_id uuid,
  window_days integer NOT NULL,
  threshold_pct numeric NOT NULL,
  current_gross numeric NOT NULL DEFAULT 0,
  previous_gross numeric NOT NULL DEFAULT 0,
  drop_pct numeric NOT NULL DEFAULT 0,
  alert boolean NOT NULL DEFAULT false,
  notified boolean NOT NULL DEFAULT false,
  notification_channels text[] NOT NULL DEFAULT '{}',
  source text NOT NULL DEFAULT 'manual',
  evaluated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON public.marketplace_sales_alert_evaluations TO authenticated;
GRANT ALL ON public.marketplace_sales_alert_evaluations TO service_role;

ALTER TABLE public.marketplace_sales_alert_evaluations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own read"
  ON public.marketplace_sales_alert_evaluations
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "own insert"
  ON public.marketplace_sales_alert_evaluations
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE INDEX IF NOT EXISTS msae_user_time_idx
  ON public.marketplace_sales_alert_evaluations (user_id, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS msae_rule_time_idx
  ON public.marketplace_sales_alert_evaluations (rule_id, evaluated_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'evaluate-sales-alerts-daily') THEN
    PERFORM cron.unschedule('evaluate-sales-alerts-daily');
  END IF;
END $$;

SELECT cron.schedule(
  'evaluate-sales-alerts-daily',
  '0 9 * * *',
  $$
  SELECT net.http_post(
    url := 'https://project--11647e07-0e3c-4691-9fd1-51b68391c870.lovable.app/api/public/hooks/evaluate-sales-alerts',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVxdGh3d2dzb3JlaWtvdGJ6ZGpuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ0OTQyNjgsImV4cCI6MjEwMDA3MDI2OH0.HUdCRuhutUR9mlDsWDlyR6_Ters2gZfrC2J8m4ozhM4'),
    body := '{"source":"cron"}'::jsonb
  );
  $$
);
