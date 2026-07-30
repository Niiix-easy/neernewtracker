ALTER TABLE public.rollup_sla_alerts
  ADD COLUMN IF NOT EXISTS ack_note TEXT,
  ADD COLUMN IF NOT EXISTS resolved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS resolved_by UUID,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS resolution_note TEXT;

ALTER TABLE public.rollup_sla_profiles
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS notify_channels TEXT[] NOT NULL DEFAULT ARRAY['internal']::text[],
  ADD COLUMN IF NOT EXISTS notify_email TEXT,
  ADD COLUMN IF NOT EXISTS notify_slack_webhook TEXT,
  ADD COLUMN IF NOT EXISTS notify_webhook_url TEXT;

CREATE TABLE IF NOT EXISTS public.rollup_sla_profile_versions (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  profile_id UUID NOT NULL REFERENCES public.rollup_sla_profiles(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  change_note TEXT,
  actor_user_id UUID,
  actor_email TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  UNIQUE (profile_id, version)
);

GRANT SELECT, INSERT ON public.rollup_sla_profile_versions TO authenticated;
GRANT ALL ON public.rollup_sla_profile_versions TO service_role;

ALTER TABLE public.rollup_sla_profile_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "sla_profile_versions_admin_select"
  ON public.rollup_sla_profile_versions FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "sla_profile_versions_admin_insert"
  ON public.rollup_sla_profile_versions FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE INDEX IF NOT EXISTS idx_sla_profile_versions_profile
  ON public.rollup_sla_profile_versions (profile_id, version DESC);
