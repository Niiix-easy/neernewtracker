
CREATE TABLE public.api_catalog_test_runs (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  route_key TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  auth_kind TEXT NOT NULL,
  status INTEGER NOT NULL,
  ok BOOLEAN NOT NULL,
  expected TEXT,
  body_snippet TEXT,
  headers JSONB NOT NULL DEFAULT '{}'::jsonb,
  viewport TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 1,
  timed_out BOOLEAN NOT NULL DEFAULT false,
  previous_status INTEGER,
  changed BOOLEAN NOT NULL DEFAULT false,
  recovered BOOLEAN NOT NULL DEFAULT false,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON public.api_catalog_test_runs TO authenticated;
GRANT ALL ON public.api_catalog_test_runs TO service_role;

ALTER TABLE public.api_catalog_test_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users insert own api catalog runs"
ON public.api_catalog_test_runs FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users read own api catalog runs"
ON public.api_catalog_test_runs FOR SELECT TO authenticated
USING (auth.uid() = user_id);

CREATE POLICY "Admins read all api catalog runs"
ON public.api_catalog_test_runs FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'admin'));

CREATE INDEX idx_api_catalog_runs_user_route_time
  ON public.api_catalog_test_runs (user_id, route_key, ran_at DESC);
CREATE INDEX idx_api_catalog_runs_route_time
  ON public.api_catalog_test_runs (route_key, ran_at DESC);
