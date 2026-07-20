-- Expose pg_cron job health to admins via a SECURITY DEFINER function
CREATE OR REPLACE FUNCTION public.admin_cron_health()
RETURNS TABLE (
  jobid bigint,
  jobname text,
  schedule text,
  active boolean,
  last_start timestamptz,
  last_end timestamptz,
  last_status text,
  runs_24h bigint,
  failures_24h bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, cron
AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  RETURN QUERY
  SELECT
    j.jobid,
    j.jobname,
    j.schedule,
    j.active,
    lr.last_start,
    lr.last_end,
    lr.last_status,
    COALESCE(agg.runs_24h, 0) AS runs_24h,
    COALESCE(agg.failures_24h, 0) AS failures_24h
  FROM cron.job j
  LEFT JOIN LATERAL (
    SELECT start_time AS last_start, end_time AS last_end, status AS last_status
    FROM cron.job_run_details d
    WHERE d.jobid = j.jobid
    ORDER BY start_time DESC
    LIMIT 1
  ) lr ON true
  LEFT JOIN LATERAL (
    SELECT
      COUNT(*) FILTER (WHERE start_time > now() - interval '24 hours') AS runs_24h,
      COUNT(*) FILTER (WHERE start_time > now() - interval '24 hours' AND status <> 'succeeded') AS failures_24h
    FROM cron.job_run_details d
    WHERE d.jobid = j.jobid
  ) agg ON true
  ORDER BY j.jobname;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_cron_health() TO authenticated;

-- Recent run details for drill-down
CREATE OR REPLACE FUNCTION public.admin_cron_recent_runs(_jobid bigint, _limit int DEFAULT 20)
RETURNS TABLE (
  runid bigint,
  status text,
  return_message text,
  start_time timestamptz,
  end_time timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, cron
AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  RETURN QUERY
  SELECT d.runid, d.status, d.return_message, d.start_time, d.end_time
  FROM cron.job_run_details d
  WHERE d.jobid = _jobid
  ORDER BY d.start_time DESC
  LIMIT LEAST(GREATEST(_limit, 1), 200);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_cron_recent_runs(bigint, int) TO authenticated;