ALTER TABLE public.rollup_notifications
  ADD COLUMN IF NOT EXISTS payload jsonb,
  ADD COLUMN IF NOT EXISTS duration_ms integer,
  ADD COLUMN IF NOT EXISTS target text;

ALTER TABLE public.rollup_retry_attempts
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS duration_ms integer;

CREATE INDEX IF NOT EXISTS rollup_notifications_created_idx ON public.rollup_notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS rollup_retry_attempts_created_idx ON public.rollup_retry_attempts (created_at DESC);