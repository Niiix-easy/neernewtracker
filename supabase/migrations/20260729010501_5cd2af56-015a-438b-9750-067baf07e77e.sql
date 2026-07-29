-- 1) Prazos configuráveis de retenção
ALTER TABLE public.retention_settings
  ADD COLUMN IF NOT EXISTS notification_attempts_days integer NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS notification_job_runs_days integer NOT NULL DEFAULT 180;

-- 2) Arquivos históricos
CREATE TABLE IF NOT EXISTS public.notification_attempt_log_archive (
  id uuid PRIMARY KEY,
  user_id uuid,
  queue_item_id uuid,
  correlation_id text,
  kind text,
  attempt_no integer,
  outcome text,
  status_after text,
  backoff_ms integer,
  next_attempt_at timestamptz,
  error text,
  source text,
  created_at timestamptz NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.notification_attempt_log_archive TO authenticated;
GRANT ALL ON public.notification_attempt_log_archive TO service_role;
ALTER TABLE public.notification_attempt_log_archive ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "attempt_archive_admin_select" ON public.notification_attempt_log_archive;
CREATE POLICY "attempt_archive_admin_select"
  ON public.notification_attempt_log_archive FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE IF NOT EXISTS public.notification_job_runs_archive (
  id uuid PRIMARY KEY,
  started_at timestamptz,
  finished_at timestamptz,
  requeued integer,
  exhausted integer,
  notified integer,
  correlations text[],
  error text,
  created_at timestamptz NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.notification_job_runs_archive TO authenticated;
GRANT ALL ON public.notification_job_runs_archive TO service_role;
ALTER TABLE public.notification_job_runs_archive ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "job_runs_archive_admin_select" ON public.notification_job_runs_archive;
CREATE POLICY "job_runs_archive_admin_select"
  ON public.notification_job_runs_archive FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- 3) Índices para paginação keyset e filtros
CREATE INDEX IF NOT EXISTS idx_nal_corr_created
  ON public.notification_attempt_log (correlation_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_nal_created
  ON public.notification_attempt_log (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_nal_source ON public.notification_attempt_log (source);
CREATE INDEX IF NOT EXISTS idx_nal_outcome ON public.notification_attempt_log (outcome);
CREATE INDEX IF NOT EXISTS idx_njr_created ON public.notification_job_runs (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_nala_corr_created
  ON public.notification_attempt_log_archive (correlation_id, created_at DESC, id DESC);

-- 4) Rotina de arquivamento (admin ou service_role via SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.archive_notification_history(
  _attempts_days integer DEFAULT NULL,
  _job_runs_days integer DEFAULT NULL
)
RETURNS TABLE(attempts_archived integer, job_runs_archived integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _s record;
  _ad integer;
  _jd integer;
  _a integer := 0;
  _j integer := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT * INTO _s FROM public.retention_settings LIMIT 1;
  _ad := GREATEST(COALESCE(_attempts_days, _s.notification_attempts_days, 90), 1);
  _jd := GREATEST(COALESCE(_job_runs_days, _s.notification_job_runs_days, 180), 1);

  WITH moved AS (
    DELETE FROM public.notification_attempt_log l
    WHERE l.created_at < now() - make_interval(days => _ad)
    RETURNING l.*
  )
  INSERT INTO public.notification_attempt_log_archive (
    id, user_id, queue_item_id, correlation_id, kind, attempt_no, outcome,
    status_after, backoff_ms, next_attempt_at, error, source, created_at
  )
  SELECT id, user_id, queue_item_id, correlation_id, kind, attempt_no, outcome,
         status_after, backoff_ms, next_attempt_at, error, source, created_at
  FROM moved
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS _a = ROW_COUNT;

  WITH moved2 AS (
    DELETE FROM public.notification_job_runs r
    WHERE r.created_at < now() - make_interval(days => _jd)
    RETURNING r.*
  )
  INSERT INTO public.notification_job_runs_archive (
    id, started_at, finished_at, requeued, exhausted, notified, correlations, error, created_at
  )
  SELECT id, started_at, finished_at, requeued, exhausted, notified, correlations, error, created_at
  FROM moved2
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS _j = ROW_COUNT;

  RETURN QUERY SELECT _a, _j;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_notification_history(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_notification_history(integer, integer) TO authenticated, service_role;

-- 5) Realtime
ALTER TABLE public.app_notification_queue REPLICA IDENTITY FULL;
ALTER TABLE public.notification_attempt_log REPLICA IDENTITY FULL;
DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.app_notification_queue;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notification_attempt_log;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;