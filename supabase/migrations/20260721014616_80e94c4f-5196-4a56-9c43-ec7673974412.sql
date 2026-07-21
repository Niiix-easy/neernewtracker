
CREATE TABLE public.stripe_batch_reprocess_jobs (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  actor_id UUID NOT NULL,
  ids UUID[] NOT NULL,
  force BOOLEAN NOT NULL DEFAULT false,
  results JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'running',
  summary JSONB,
  processed_count INTEGER NOT NULL DEFAULT 0,
  total_count INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

GRANT SELECT, INSERT, UPDATE ON public.stripe_batch_reprocess_jobs TO authenticated;
GRANT ALL ON public.stripe_batch_reprocess_jobs TO service_role;

ALTER TABLE public.stripe_batch_reprocess_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can read batch jobs"
  ON public.stripe_batch_reprocess_jobs FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can create batch jobs"
  ON public.stripe_batch_reprocess_jobs FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin') AND actor_id = auth.uid());

CREATE POLICY "Admins can update batch jobs"
  ON public.stripe_batch_reprocess_jobs FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE INDEX idx_batch_jobs_actor_created ON public.stripe_batch_reprocess_jobs (actor_id, created_at DESC);
CREATE INDEX idx_batch_jobs_status ON public.stripe_batch_reprocess_jobs (status, created_at DESC);
