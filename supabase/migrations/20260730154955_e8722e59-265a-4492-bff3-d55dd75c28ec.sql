-- ============================================================
-- MÓDULO A — Rollup Health (alertas de falha/atraso do rollup)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.campaign_rollup_alert_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  max_delay_hours integer NOT NULL DEFAULT 26,
  auto_requeue boolean NOT NULL DEFAULT true,
  requeue_window_days integer NOT NULL DEFAULT 7,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
GRANT SELECT, INSERT, UPDATE ON public.campaign_rollup_alert_settings TO authenticated;
GRANT ALL ON public.campaign_rollup_alert_settings TO service_role;
ALTER TABLE public.campaign_rollup_alert_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS crs_admin_select ON public.campaign_rollup_alert_settings;
CREATE POLICY crs_admin_select ON public.campaign_rollup_alert_settings
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(),'admin'));
DROP POLICY IF EXISTS crs_admin_write ON public.campaign_rollup_alert_settings;
CREATE POLICY crs_admin_write ON public.campaign_rollup_alert_settings
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'admin'))
  WITH CHECK (public.has_role(auth.uid(),'admin'));

INSERT INTO public.campaign_rollup_alert_settings (max_delay_hours, auto_requeue, requeue_window_days)
SELECT 26, true, 7
WHERE NOT EXISTS (SELECT 1 FROM public.campaign_rollup_alert_settings);

CREATE TABLE IF NOT EXISTS public.campaign_rollup_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,                      -- 'failure' | 'delay'
  detail text,
  run_id uuid,
  last_success_at timestamptz,
  delay_hours numeric,
  requeued boolean NOT NULL DEFAULT false,
  requeue_result text,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaign_rollup_alerts_created_idx ON public.campaign_rollup_alerts (created_at DESC);
GRANT SELECT, INSERT, UPDATE ON public.campaign_rollup_alerts TO authenticated;
GRANT ALL ON public.campaign_rollup_alerts TO service_role;
ALTER TABLE public.campaign_rollup_alerts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cra_admin_select ON public.campaign_rollup_alerts;
CREATE POLICY cra_admin_select ON public.campaign_rollup_alerts
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(),'admin'));
DROP POLICY IF EXISTS cra_admin_write ON public.campaign_rollup_alerts;
CREATE POLICY cra_admin_write ON public.campaign_rollup_alerts
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'admin'))
  WITH CHECK (public.has_role(auth.uid(),'admin'));

-- ============================================================
-- MÓDULO B — Recálculo incremental por janela de datas
-- ============================================================
CREATE OR REPLACE FUNCTION public.rollup_campaign_metrics_range(_from date, _to date)
RETURNS TABLE(rows_upserted integer, day_from date, day_to date)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _n integer := 0;
  _f date := LEAST(_from, _to);
  _t date := GREATEST(_from, _to);
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF (_t - _f) > 180 THEN
    RAISE EXCEPTION 'janela maior que 180 dias';
  END IF;

  WITH ev AS (
    SELECT
      (e.occurred_at AT TIME ZONE 'UTC')::date AS day,
      e.pixel_key, e.source, e.medium, e.campaign,
      COUNT(*)::int AS events_count,
      COUNT(*) FILTER (WHERE e.event_category = 'page')::int AS pageviews_count,
      COUNT(*) FILTER (WHERE e.event_category = 'intent')::int AS intent_count,
      COUNT(*) FILTER (WHERE e.event_category = 'commerce')::int AS conversions_count,
      COALESCE(SUM(e.value) FILTER (WHERE e.event_category = 'commerce'), 0) AS revenue,
      COUNT(DISTINCT e.visitor_id)::int AS visitors_count,
      COUNT(DISTINCT e.session_id)::int AS sessions_from_events
    FROM public.tracking_events e
    WHERE (e.occurred_at AT TIME ZONE 'UTC')::date BETWEEN _f AND _t
    GROUP BY 1,2,3,4,5
  ),
  se AS (
    SELECT
      (s.started_at AT TIME ZONE 'UTC')::date AS day,
      s.pixel_key,
      COALESCE(s.source,'direct') AS source,
      s.medium, s.campaign,
      COUNT(*)::int AS sessions_count,
      COALESCE(AVG(s.duration_ms),0)::bigint AS avg_duration_ms,
      COALESCE(AVG(s.max_scroll_pct),0)::int AS avg_scroll_pct,
      COUNT(*) FILTER (WHERE s.pages_count <= 1 AND s.duration_ms < 10000)::int AS bounce_sessions
    FROM public.visitor_sessions s
    WHERE (s.started_at AT TIME ZONE 'UTC')::date BETWEEN _f AND _t
    GROUP BY 1,2,3,4,5
  ),
  merged AS (
    SELECT
      COALESCE(ev.day, se.day) AS day,
      COALESCE(ev.pixel_key, se.pixel_key) AS pixel_key,
      COALESCE(ev.source, se.source, 'direct') AS source,
      COALESCE(ev.medium, se.medium) AS medium,
      COALESCE(ev.campaign, se.campaign) AS campaign,
      COALESCE(se.sessions_count, ev.sessions_from_events, 0) AS sessions_count,
      COALESCE(ev.visitors_count, 0) AS visitors_count,
      COALESCE(ev.events_count, 0) AS events_count,
      COALESCE(ev.pageviews_count, 0) AS pageviews_count,
      COALESCE(ev.intent_count, 0) AS intent_count,
      COALESCE(ev.conversions_count, 0) AS conversions_count,
      COALESCE(ev.revenue, 0) AS revenue,
      COALESCE(se.avg_duration_ms, 0) AS avg_duration_ms,
      COALESCE(se.avg_scroll_pct, 0) AS avg_scroll_pct,
      COALESCE(se.bounce_sessions, 0) AS bounce_sessions
    FROM ev
    FULL OUTER JOIN se
      ON ev.day = se.day
     AND COALESCE(ev.pixel_key,'') = COALESCE(se.pixel_key,'')
     AND ev.source = se.source
     AND COALESCE(ev.medium,'') = COALESCE(se.medium,'')
     AND COALESCE(ev.campaign,'') = COALESCE(se.campaign,'')
  ),
  ins AS (
    INSERT INTO public.campaign_metrics AS cm (
      day, pixel_key, source, medium, campaign, sessions_count, visitors_count,
      events_count, pageviews_count, intent_count, conversions_count, revenue,
      avg_duration_ms, avg_scroll_pct, bounce_sessions, computed_at
    )
    SELECT day, pixel_key, source, medium, campaign, sessions_count, visitors_count,
           events_count, pageviews_count, intent_count, conversions_count, revenue,
           avg_duration_ms, avg_scroll_pct, bounce_sessions, now()
    FROM merged
    ON CONFLICT (day, COALESCE(pixel_key,''), source, COALESCE(medium,''), COALESCE(campaign,''))
    DO UPDATE SET
      sessions_count = EXCLUDED.sessions_count,
      visitors_count = EXCLUDED.visitors_count,
      events_count = EXCLUDED.events_count,
      pageviews_count = EXCLUDED.pageviews_count,
      intent_count = EXCLUDED.intent_count,
      conversions_count = EXCLUDED.conversions_count,
      revenue = EXCLUDED.revenue,
      avg_duration_ms = EXCLUDED.avg_duration_ms,
      avg_scroll_pct = EXCLUDED.avg_scroll_pct,
      bounce_sessions = EXCLUDED.bounce_sessions,
      computed_at = now()
    RETURNING 1
  )
  SELECT COUNT(*)::int INTO _n FROM ins;

  RETURN QUERY SELECT _n, _f, _t;
END;
$function$;
REVOKE ALL ON FUNCTION public.rollup_campaign_metrics_range(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rollup_campaign_metrics_range(date, date) TO authenticated, service_role;

-- ============================================================
-- MÓDULO C — Exportação assíncrona (job + link assinado)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.campaign_export_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  actor_email text,
  format text NOT NULL DEFAULT 'csv',
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued',   -- queued | running | ready | error | expired
  rows_count integer NOT NULL DEFAULT 0,
  bytes_count integer NOT NULL DEFAULT 0,
  sha256 text,
  content text,
  error text,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '2 hours',
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS campaign_export_jobs_user_idx ON public.campaign_export_jobs (user_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON public.campaign_export_jobs TO authenticated;
GRANT ALL ON public.campaign_export_jobs TO service_role;
ALTER TABLE public.campaign_export_jobs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cej_own_select ON public.campaign_export_jobs;
CREATE POLICY cej_own_select ON public.campaign_export_jobs
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.has_role(auth.uid(),'admin'));
DROP POLICY IF EXISTS cej_own_write ON public.campaign_export_jobs;
CREATE POLICY cej_own_write ON public.campaign_export_jobs
  FOR ALL TO authenticated
  USING (user_id = auth.uid() AND public.has_role(auth.uid(),'admin'))
  WITH CHECK (user_id = auth.uid() AND public.has_role(auth.uid(),'admin'));

-- ============================================================
-- MÓDULO D — Reconciliação eventos normalizados x agregados
-- ============================================================
CREATE OR REPLACE FUNCTION public.campaign_reconciliation(_days integer DEFAULT 14)
RETURNS TABLE(
  day date,
  source text,
  events_raw bigint,
  events_agg bigint,
  sessions_raw bigint,
  sessions_agg bigint,
  events_diff bigint,
  sessions_diff bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _d integer := GREATEST(LEAST(COALESCE(_days,14), 180), 1);
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  RETURN QUERY
  WITH ev AS (
    SELECT (e.occurred_at AT TIME ZONE 'UTC')::date AS d,
           COALESCE(e.source,'direct') AS s,
           COUNT(*)::bigint AS c,
           COUNT(DISTINCT e.session_id)::bigint AS sc
    FROM public.tracking_events e
    WHERE e.occurred_at >= now() - make_interval(days => _d)
    GROUP BY 1,2
  ),
  ag AS (
    SELECT m.day AS d, m.source AS s,
           SUM(m.events_count)::bigint AS c,
           SUM(m.sessions_count)::bigint AS sc
    FROM public.campaign_metrics m
    WHERE m.day >= (now() - make_interval(days => _d))::date
    GROUP BY 1,2
  )
  SELECT
    COALESCE(ev.d, ag.d),
    COALESCE(ev.s, ag.s),
    COALESCE(ev.c, 0),
    COALESCE(ag.c, 0),
    COALESCE(ev.sc, 0),
    COALESCE(ag.sc, 0),
    COALESCE(ev.c, 0) - COALESCE(ag.c, 0),
    COALESCE(ev.sc, 0) - COALESCE(ag.sc, 0)
  FROM ev FULL OUTER JOIN ag ON ev.d = ag.d AND ev.s = ag.s
  ORDER BY 1 DESC, 2;
END;
$function$;
REVOKE ALL ON FUNCTION public.campaign_reconciliation(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.campaign_reconciliation(integer) TO authenticated, service_role;