
CREATE TABLE IF NOT EXISTS public.plan_change_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES public.subscription_plans(id) ON DELETE CASCADE,
  plan_slug TEXT NOT NULL,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  field TEXT,
  old_value JSONB,
  new_value JSONB,
  delta_cents INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plan_change_history_plan_id_idx ON public.plan_change_history(plan_id, created_at DESC);

GRANT SELECT ON public.plan_change_history TO authenticated;
GRANT ALL ON public.plan_change_history TO service_role;

ALTER TABLE public.plan_change_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view plan history"
  ON public.plan_change_history FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE IF NOT EXISTS public.plan_sync_state (
  id INTEGER PRIMARY KEY DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'idle',
  locked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  locked_at TIMESTAMPTZ,
  last_run_at TIMESTAMPTZ,
  last_result JSONB,
  last_error TEXT,
  CONSTRAINT plan_sync_state_singleton CHECK (id = 1)
);

INSERT INTO public.plan_sync_state (id, status) VALUES (1, 'idle')
ON CONFLICT (id) DO NOTHING;

GRANT SELECT ON public.plan_sync_state TO authenticated;
GRANT ALL ON public.plan_sync_state TO service_role;

ALTER TABLE public.plan_sync_state ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view sync state"
  ON public.plan_sync_state FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
