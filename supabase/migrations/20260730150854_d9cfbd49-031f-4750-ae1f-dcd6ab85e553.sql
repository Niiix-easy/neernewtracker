
-- ============ VISITORS ============
CREATE TABLE public.visitors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_key text NOT NULL UNIQUE,
  pixel_key text,
  email text,
  phone text,
  pixel_id text,
  media_ids jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_source text,
  last_source text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  sessions_count integer NOT NULL DEFAULT 0,
  events_count integer NOT NULL DEFAULT 0,
  total_time_ms bigint NOT NULL DEFAULT 0,
  max_scroll_pct integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.visitors TO authenticated;
GRANT ALL ON public.visitors TO service_role;
ALTER TABLE public.visitors ENABLE ROW LEVEL SECURITY;
CREATE POLICY "visitors_admin_select" ON public.visitors FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.visitor_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id uuid NOT NULL REFERENCES public.visitors(id) ON DELETE CASCADE,
  kind text NOT NULL,
  value text NOT NULL,
  source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, value)
);
CREATE INDEX visitor_identities_visitor_idx ON public.visitor_identities(visitor_id);
GRANT SELECT ON public.visitor_identities TO authenticated;
GRANT ALL ON public.visitor_identities TO service_role;
ALTER TABLE public.visitor_identities ENABLE ROW LEVEL SECURITY;
CREATE POLICY "visitor_identities_admin_select" ON public.visitor_identities FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.visitor_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id uuid NOT NULL REFERENCES public.visitors(id) ON DELETE CASCADE,
  device_hash text NOT NULL,
  ua text,
  browser text,
  os text,
  device_type text,
  screen text,
  timezone text,
  language text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (visitor_id, device_hash)
);
GRANT SELECT ON public.visitor_devices TO authenticated;
GRANT ALL ON public.visitor_devices TO service_role;
ALTER TABLE public.visitor_devices ENABLE ROW LEVEL SECURITY;
CREATE POLICY "visitor_devices_admin_select" ON public.visitor_devices FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.visitor_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id uuid NOT NULL REFERENCES public.visitors(id) ON DELETE CASCADE,
  session_key text NOT NULL UNIQUE,
  pixel_key text,
  source text,
  medium text,
  campaign text,
  landing_url text,
  referrer text,
  ip_hash text,
  ua text,
  country text,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_event_at timestamptz NOT NULL DEFAULT now(),
  duration_ms bigint NOT NULL DEFAULT 0,
  events_count integer NOT NULL DEFAULT 0,
  pages_count integer NOT NULL DEFAULT 0,
  max_scroll_pct integer NOT NULL DEFAULT 0
);
CREATE INDEX visitor_sessions_visitor_idx ON public.visitor_sessions(visitor_id);
GRANT SELECT ON public.visitor_sessions TO authenticated;
GRANT ALL ON public.visitor_sessions TO service_role;
ALTER TABLE public.visitor_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "visitor_sessions_admin_select" ON public.visitor_sessions FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- ============ EVENT ENGINE ============
CREATE TABLE public.tracking_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id uuid REFERENCES public.visitors(id) ON DELETE SET NULL,
  session_id uuid REFERENCES public.visitor_sessions(id) ON DELETE SET NULL,
  pixel_key text,
  event_name text NOT NULL,
  event_category text NOT NULL DEFAULT 'other',
  source text NOT NULL DEFAULT 'direct',
  medium text,
  campaign text,
  content text,
  term text,
  click_ids jsonb NOT NULL DEFAULT '{}'::jsonb,
  url text,
  page_path text,
  referrer text,
  value numeric,
  currency text,
  props jsonb NOT NULL DEFAULT '{}'::jsonb,
  behavior jsonb NOT NULL DEFAULT '{}'::jsonb,
  ingest_source text NOT NULL DEFAULT 'pixel',
  dedupe_key text UNIQUE,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tracking_events_occurred_idx ON public.tracking_events(occurred_at DESC);
CREATE INDEX tracking_events_visitor_idx ON public.tracking_events(visitor_id);
CREATE INDEX tracking_events_source_idx ON public.tracking_events(source);
GRANT SELECT ON public.tracking_events TO authenticated;
GRANT ALL ON public.tracking_events TO service_role;
ALTER TABLE public.tracking_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tracking_events_admin_select" ON public.tracking_events FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- ============ FRAUD SHIELD ============
CREATE TABLE public.fraud_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id uuid REFERENCES public.visitors(id) ON DELETE CASCADE,
  session_id uuid REFERENCES public.visitor_sessions(id) ON DELETE SET NULL,
  signal_type text NOT NULL,
  severity integer NOT NULL DEFAULT 1,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fraud_signals_visitor_idx ON public.fraud_signals(visitor_id);
GRANT SELECT ON public.fraud_signals TO authenticated;
GRANT ALL ON public.fraud_signals TO service_role;
ALTER TABLE public.fraud_signals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fraud_signals_admin_select" ON public.fraud_signals FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.visitor_fraud_state (
  visitor_id uuid PRIMARY KEY REFERENCES public.visitors(id) ON DELETE CASCADE,
  is_bot boolean NOT NULL DEFAULT false,
  is_vpn boolean NOT NULL DEFAULT false,
  is_datacenter boolean NOT NULL DEFAULT false,
  is_automated boolean NOT NULL DEFAULT false,
  trust_score integer NOT NULL DEFAULT 100,
  risk_level text NOT NULL DEFAULT 'low',
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.visitor_fraud_state TO authenticated;
GRANT ALL ON public.visitor_fraud_state TO service_role;
ALTER TABLE public.visitor_fraud_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY "visitor_fraud_state_admin_select" ON public.visitor_fraud_state FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- ============ VISITOR SCORE ============
CREATE TABLE public.visitor_scores (
  visitor_id uuid PRIMARY KEY REFERENCES public.visitors(id) ON DELETE CASCADE,
  score integer NOT NULL DEFAULT 0,
  tier text NOT NULL DEFAULT 'cold',
  breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
  computed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visitor_scores_score_idx ON public.visitor_scores(score DESC);
GRANT SELECT ON public.visitor_scores TO authenticated;
GRANT ALL ON public.visitor_scores TO service_role;
ALTER TABLE public.visitor_scores ENABLE ROW LEVEL SECURITY;
CREATE POLICY "visitor_scores_admin_select" ON public.visitor_scores FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER visitors_set_updated_at BEFORE UPDATE ON public.visitors
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
