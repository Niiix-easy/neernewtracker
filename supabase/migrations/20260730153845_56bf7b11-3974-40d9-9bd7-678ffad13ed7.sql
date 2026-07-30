CREATE TABLE IF NOT EXISTS public.campaign_rollup_runs (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  source text NOT NULL DEFAULT 'cron',
  actor_user_id uuid,
  actor_email text,
  window_days integer NOT NULL DEFAULT 7,
  rows_upserted integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'success',
  error text,
  started_at timestamp with time zone NOT NULL DEFAULT now(),
  finished_at timestamp with time zone
);

GRANT SELECT, INSERT ON public.campaign_rollup_runs TO authenticated;
GRANT ALL ON public.campaign_rollup_runs TO service_role;

ALTER TABLE public.campaign_rollup_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "campaign_rollup_runs_admin_select" ON public.campaign_rollup_runs
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "campaign_rollup_runs_admin_insert" ON public.campaign_rollup_runs
  FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin') AND actor_user_id = auth.uid());

CREATE INDEX IF NOT EXISTS campaign_rollup_runs_started_idx ON public.campaign_rollup_runs (started_at DESC);