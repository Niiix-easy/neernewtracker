ALTER TABLE public.trail_export_downloads
  ADD COLUMN IF NOT EXISTS format text NOT NULL DEFAULT 'json',
  ADD COLUMN IF NOT EXISTS filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS offset_rows integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS limit_rows integer;

ALTER TABLE public.notification_alert_thresholds
  ADD COLUMN IF NOT EXISTS error_type_threshold integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS error_window_minutes integer NOT NULL DEFAULT 60;

ALTER TABLE public.notification_threshold_alerts
  ADD COLUMN IF NOT EXISTS error_type text,
  ADD COLUMN IF NOT EXISTS target_correlation_id text;

CREATE INDEX IF NOT EXISTS notification_attempt_log_created_idx
  ON public.notification_attempt_log (created_at DESC);