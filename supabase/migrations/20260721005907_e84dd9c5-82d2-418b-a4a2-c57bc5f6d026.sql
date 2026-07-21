ALTER TABLE public.stripe_webhook_deliveries
  ADD COLUMN IF NOT EXISTS headers jsonb,
  ADD COLUMN IF NOT EXISTS metadata jsonb;

CREATE TABLE IF NOT EXISTS public.monitor_check_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid,
  window_evaluated int NOT NULL,
  duplicates int NOT NULL,
  rate numeric NOT NULL,
  threshold numeric NOT NULL,
  triggered boolean NOT NULL,
  correlation_filter text,
  sample_event_ids jsonb,
  sample_correlation_ids jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mcr_created ON public.monitor_check_runs(created_at DESC);

GRANT SELECT ON public.monitor_check_runs TO authenticated;
GRANT ALL ON public.monitor_check_runs TO service_role;

ALTER TABLE public.monitor_check_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read monitor_check_runs"
  ON public.monitor_check_runs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));