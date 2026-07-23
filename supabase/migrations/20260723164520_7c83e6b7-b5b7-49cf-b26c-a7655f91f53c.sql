
CREATE TABLE IF NOT EXISTS public.export_audit_log (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_email TEXT,
  route TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL,
  scope TEXT,
  filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  correlation_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  attempt_count INT NOT NULL DEFAULT 1,
  bytes INT,
  row_count INT,
  latency_ms INT,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT export_audit_format_check CHECK (format IN ('csv','json','pdf','zip','other')),
  CONSTRAINT export_audit_status_check CHECK (status IN ('pending','success','error','canceled','rate_limited','partial'))
);

CREATE INDEX IF NOT EXISTS export_audit_user_started_idx ON public.export_audit_log(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS export_audit_format_started_idx ON public.export_audit_log(format, started_at DESC);
CREATE INDEX IF NOT EXISTS export_audit_status_idx ON public.export_audit_log(status);

GRANT SELECT, INSERT, UPDATE ON public.export_audit_log TO authenticated;
GRANT ALL ON public.export_audit_log TO service_role;

ALTER TABLE public.export_audit_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view export audit" ON public.export_audit_log;
CREATE POLICY "Admins can view export audit"
ON public.export_audit_log
FOR SELECT
TO authenticated
USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "User can view own export audit" ON public.export_audit_log;
CREATE POLICY "User can view own export audit"
ON public.export_audit_log
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "User can insert own export audit" ON public.export_audit_log;
CREATE POLICY "User can insert own export audit"
ON public.export_audit_log
FOR INSERT
TO authenticated
WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "User can update own export audit" ON public.export_audit_log;
CREATE POLICY "User can update own export audit"
ON public.export_audit_log
FOR UPDATE
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.check_export_rate_limit(
  _format TEXT,
  _window_seconds INT DEFAULT 60,
  _max_attempts INT DEFAULT 10
)
RETURNS TABLE(allowed BOOLEAN, attempts BIGINT, window_seconds INT, max_attempts INT, retry_after_seconds INT)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid UUID := auth.uid();
  _count BIGINT := 0;
  _oldest TIMESTAMPTZ;
BEGIN
  IF _uid IS NULL THEN
    RETURN QUERY SELECT FALSE, 0::BIGINT, _window_seconds, _max_attempts, _window_seconds;
    RETURN;
  END IF;

  SELECT COUNT(*), MIN(started_at) INTO _count, _oldest
  FROM public.export_audit_log
  WHERE user_id = _uid
    AND format = _format
    AND started_at > now() - make_interval(secs => _window_seconds);

  RETURN QUERY SELECT
    (_count < _max_attempts) AS allowed,
    _count AS attempts,
    _window_seconds,
    _max_attempts,
    CASE
      WHEN _count < _max_attempts THEN 0
      ELSE GREATEST(0, _window_seconds - EXTRACT(EPOCH FROM (now() - _oldest))::INT)
    END AS retry_after_seconds;
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_export_rate_limit(TEXT, INT, INT) TO authenticated;
