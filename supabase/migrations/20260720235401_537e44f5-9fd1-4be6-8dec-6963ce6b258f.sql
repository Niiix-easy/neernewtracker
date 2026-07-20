CREATE TABLE IF NOT EXISTS public.stripe_webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  correlation_id text NOT NULL,
  stripe_event_id text,
  event_type text,
  env text NOT NULL CHECK (env IN ('sandbox','live')),
  source text NOT NULL CHECK (source IN ('real','mock')),
  outcome text NOT NULL CHECK (outcome IN ('processed','duplicate','failed')),
  duplicate boolean NOT NULL DEFAULT false,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_swd_created ON public.stripe_webhook_deliveries(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_swd_duplicate ON public.stripe_webhook_deliveries(created_at DESC) WHERE duplicate = true;
CREATE INDEX IF NOT EXISTS idx_swd_event ON public.stripe_webhook_deliveries(stripe_event_id);

GRANT SELECT ON public.stripe_webhook_deliveries TO authenticated;
GRANT ALL ON public.stripe_webhook_deliveries TO service_role;

ALTER TABLE public.stripe_webhook_deliveries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read stripe_webhook_deliveries"
  ON public.stripe_webhook_deliveries FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));