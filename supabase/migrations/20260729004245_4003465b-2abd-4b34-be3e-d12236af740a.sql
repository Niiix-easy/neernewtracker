CREATE TABLE public.notification_retry_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  correlation_id text NOT NULL,
  idempotency_key text,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  attempts_in_window integer NOT NULL DEFAULT 1,
  last_result jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_run_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, correlation_id)
);

CREATE UNIQUE INDEX notification_retry_claims_idem_key
  ON public.notification_retry_claims (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

GRANT SELECT ON public.notification_retry_claims TO authenticated;
GRANT ALL ON public.notification_retry_claims TO service_role;
ALTER TABLE public.notification_retry_claims ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own claims readable"
  ON public.notification_retry_claims FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "service manages claims"
  ON public.notification_retry_claims FOR ALL TO service_role
  USING (true) WITH CHECK (true);

CREATE TRIGGER notification_retry_claims_updated_at
  BEFORE UPDATE ON public.notification_retry_claims
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.notification_job_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  requeued integer NOT NULL DEFAULT 0,
  exhausted integer NOT NULL DEFAULT 0,
  notified integer NOT NULL DEFAULT 0,
  correlations text[] NOT NULL DEFAULT '{}'::text[],
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX notification_job_runs_started_idx ON public.notification_job_runs (started_at DESC);

GRANT SELECT ON public.notification_job_runs TO authenticated;
GRANT ALL ON public.notification_job_runs TO service_role;
ALTER TABLE public.notification_job_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read job runs"
  ON public.notification_job_runs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "service manages job runs"
  ON public.notification_job_runs FOR ALL TO service_role
  USING (true) WITH CHECK (true);