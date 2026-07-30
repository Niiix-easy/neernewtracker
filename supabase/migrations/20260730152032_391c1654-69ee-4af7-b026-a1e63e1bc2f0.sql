CREATE TABLE IF NOT EXISTS public.campaign_metrics (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  day DATE NOT NULL,
  pixel_key TEXT,
  source TEXT NOT NULL DEFAULT 'direct',
  medium TEXT,
  campaign TEXT,
  sessions_count INTEGER NOT NULL DEFAULT 0,
  visitors_count INTEGER NOT NULL DEFAULT 0,
  events_count INTEGER NOT NULL DEFAULT 0,
  pageviews_count INTEGER NOT NULL DEFAULT 0,
  intent_count INTEGER NOT NULL DEFAULT 0,
  conversions_count INTEGER NOT NULL DEFAULT 0,
  revenue NUMERIC NOT NULL DEFAULT 0,
  avg_duration_ms BIGINT NOT NULL DEFAULT 0,
  avg_scroll_pct INTEGER NOT NULL DEFAULT 0,
  bounce_sessions INTEGER NOT NULL DEFAULT 0,
  computed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS campaign_metrics_unique_idx
  ON public.campaign_metrics (day, COALESCE(pixel_key,''), source, COALESCE(medium,''), COALESCE(campaign,''));
CREATE INDEX IF NOT EXISTS campaign_metrics_day_idx ON public.campaign_metrics (day DESC);

GRANT SELECT ON public.campaign_metrics TO authenticated;
GRANT ALL ON public.campaign_metrics TO service_role;

ALTER TABLE public.campaign_metrics ENABLE ROW LEVEL SECURITY;

CREATE POLICY "campaign_metrics_admin_select" ON public.campaign_metrics
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.rollup_campaign_metrics(_days INTEGER DEFAULT 7)
RETURNS TABLE(rows_upserted INTEGER, window_days INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _d INTEGER := GREATEST(LEAST(COALESCE(_days, 7), 180), 1);
  _n INTEGER := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  WITH ev AS (
    SELECT
      (e.occurred_at AT TIME ZONE 'UTC')::date AS day,
      e.pixel_key,
      e.source,
      e.medium,
      e.campaign,
      COUNT(*)::int AS events_count,
      COUNT(*) FILTER (WHERE e.event_category = 'page')::int AS pageviews_count,
      COUNT(*) FILTER (WHERE e.event_category = 'intent')::int AS intent_count,
      COUNT(*) FILTER (WHERE e.event_category = 'commerce')::int AS conversions_count,
      COALESCE(SUM(e.value) FILTER (WHERE e.event_category = 'commerce'), 0) AS revenue,
      COUNT(DISTINCT e.visitor_id)::int AS visitors_count,
      COUNT(DISTINCT e.session_id)::int AS sessions_from_events
    FROM public.tracking_events e
    WHERE e.occurred_at >= now() - make_interval(days => _d)
    GROUP BY 1,2,3,4,5
  ),
  se AS (
    SELECT
      (s.started_at AT TIME ZONE 'UTC')::date AS day,
      s.pixel_key,
      COALESCE(s.source, 'direct') AS source,
      s.medium,
      s.campaign,
      COUNT(*)::int AS sessions_count,
      COALESCE(AVG(s.duration_ms), 0)::bigint AS avg_duration_ms,
      COALESCE(AVG(s.max_scroll_pct), 0)::int AS avg_scroll_pct,
      COUNT(*) FILTER (WHERE s.pages_count <= 1 AND s.duration_ms < 10000)::int AS bounce_sessions
    FROM public.visitor_sessions s
    WHERE s.started_at >= now() - make_interval(days => _d)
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
    SELECT
      day, pixel_key, source, medium, campaign, sessions_count, visitors_count,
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

  RETURN QUERY SELECT _n, _d;
END;
$$;

REVOKE ALL ON FUNCTION public.rollup_campaign_metrics(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rollup_campaign_metrics(INTEGER) TO authenticated, service_role;