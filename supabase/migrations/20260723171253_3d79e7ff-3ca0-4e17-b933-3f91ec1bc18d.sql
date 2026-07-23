
CREATE UNIQUE INDEX IF NOT EXISTS export_audit_log_user_corr_uniq
  ON public.export_audit_log (user_id, correlation_id)
  WHERE correlation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.claim_export_audit(
  _format text,
  _route text,
  _scope text,
  _filters jsonb,
  _correlation_id text,
  _attempt int
)
RETURNS TABLE(id uuid, status text, started_at timestamptz, reused boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _email text;
  _existing_id uuid;
  _existing_status text;
  _existing_started timestamptz;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;

  IF _correlation_id IS NOT NULL THEN
    SELECT l.id, l.status, l.started_at
      INTO _existing_id, _existing_status, _existing_started
    FROM public.export_audit_log l
    WHERE l.user_id = _uid AND l.correlation_id = _correlation_id
    LIMIT 1;

    IF _existing_id IS NOT NULL THEN
      IF _existing_status NOT IN ('success','canceled','rate_limited') THEN
        UPDATE public.export_audit_log
        SET attempt_count = GREATEST(attempt_count, _attempt)
        WHERE id = _existing_id;
      END IF;
      RETURN QUERY SELECT _existing_id, _existing_status, _existing_started, TRUE;
      RETURN;
    END IF;
  END IF;

  SELECT (auth.jwt() ->> 'email') INTO _email;

  INSERT INTO public.export_audit_log
    (user_id, actor_email, route, format, scope, filters, correlation_id, status, attempt_count)
  VALUES
    (_uid, _email, COALESCE(_route,''), _format, _scope, COALESCE(_filters,'{}'::jsonb), _correlation_id, 'pending', _attempt)
  RETURNING export_audit_log.id, export_audit_log.status, export_audit_log.started_at
    INTO _existing_id, _existing_status, _existing_started;

  RETURN QUERY SELECT _existing_id, _existing_status, _existing_started, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_export_audit(text,text,text,jsonb,text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_export_audit(text,text,text,jsonb,text,int) TO authenticated;

CREATE OR REPLACE FUNCTION public.export_health_stats(_window_minutes int DEFAULT 15)
RETURNS TABLE(
  format text,
  total bigint,
  successes bigint,
  errors bigint,
  aborts bigint,
  rate_limited bigint,
  partial bigint,
  failure_pct numeric,
  avg_latency_ms numeric,
  p95_latency_ms numeric
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  WITH base AS (
    SELECT * FROM public.export_audit_log
    WHERE started_at > now() - make_interval(mins => GREATEST(_window_minutes, 1))
  )
  SELECT
    b.format,
    COUNT(*)::bigint,
    COUNT(*) FILTER (WHERE status = 'success')::bigint,
    COUNT(*) FILTER (WHERE status = 'error')::bigint,
    COUNT(*) FILTER (WHERE status = 'canceled')::bigint,
    COUNT(*) FILTER (WHERE status = 'rate_limited')::bigint,
    COUNT(*) FILTER (WHERE status = 'partial')::bigint,
    ROUND(
      100.0 * COUNT(*) FILTER (WHERE status IN ('error','canceled','rate_limited'))
      / NULLIF(COUNT(*),0)::numeric, 2
    ),
    ROUND(AVG(latency_ms)::numeric, 0),
    ROUND((percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms))::numeric, 0)
  FROM base b
  GROUP BY b.format
  ORDER BY b.format;
$$;

REVOKE ALL ON FUNCTION public.export_health_stats(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.export_health_stats(int) TO authenticated;
