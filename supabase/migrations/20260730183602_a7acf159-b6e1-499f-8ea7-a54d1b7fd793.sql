CREATE TABLE public.retention_cleanup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  correlation_id text NOT NULL,
  source text NOT NULL DEFAULT 'cron',
  status text NOT NULL DEFAULT 'success',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  duration_ms integer NOT NULL DEFAULT 0,
  deleted_total integer NOT NULL DEFAULT 0,
  tables_ok integer NOT NULL DEFAULT 0,
  tables_failed integer NOT NULL DEFAULT 0,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_retention_cleanup_runs_started ON public.retention_cleanup_runs (started_at DESC);
CREATE INDEX idx_retention_cleanup_runs_correlation ON public.retention_cleanup_runs (correlation_id);

GRANT SELECT ON public.retention_cleanup_runs TO authenticated;
GRANT ALL ON public.retention_cleanup_runs TO service_role;

ALTER TABLE public.retention_cleanup_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read retention cleanup runs"
ON public.retention_cleanup_runs FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admins insert retention cleanup runs"
ON public.retention_cleanup_runs FOR INSERT TO authenticated
WITH CHECK (public.has_role(auth.uid(), 'admin'));