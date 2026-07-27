ALTER TABLE public.export_audit_log
  ADD COLUMN IF NOT EXISTS timeline jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE OR REPLACE FUNCTION public.purge_export_audit(_older_than_days integer DEFAULT 30, _statuses text[] DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _deleted integer := 0;
  _days integer := GREATEST(COALESCE(_older_than_days, 30), 1);
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;

  DELETE FROM public.export_audit_log l
  WHERE l.user_id = _uid
    AND l.started_at < now() - make_interval(days => _days)
    AND (_statuses IS NULL OR array_length(_statuses, 1) IS NULL OR l.status = ANY(_statuses));

  GET DIAGNOSTICS _deleted = ROW_COUNT;
  RETURN _deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_export_audit(integer, text[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.purge_export_audit(integer, text[]) TO authenticated, service_role;