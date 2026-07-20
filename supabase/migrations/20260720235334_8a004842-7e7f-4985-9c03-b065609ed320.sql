ALTER TABLE public.subscription_events
  ADD COLUMN IF NOT EXISTS correlation_id text,
  ADD COLUMN IF NOT EXISTS duplicate boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_subscription_events_duplicate
  ON public.subscription_events(created_at DESC)
  WHERE duplicate = true;

CREATE INDEX IF NOT EXISTS idx_subscription_events_correlation
  ON public.subscription_events(correlation_id)
  WHERE correlation_id IS NOT NULL;