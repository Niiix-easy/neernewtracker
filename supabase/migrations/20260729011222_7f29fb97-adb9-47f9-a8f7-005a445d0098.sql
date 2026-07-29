CREATE TABLE IF NOT EXISTS public.trail_export_downloads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NOT NULL,
  actor_email text,
  correlation_id text NOT NULL,
  status text NOT NULL DEFAULT 'allowed',
  include_archive boolean NOT NULL DEFAULT false,
  rows_returned integer NOT NULL DEFAULT 0,
  bytes integer NOT NULL DEFAULT 0,
  truncated boolean NOT NULL DEFAULT false,
  client_ip text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.trail_export_downloads TO authenticated;
GRANT ALL ON public.trail_export_downloads TO service_role;

ALTER TABLE public.trail_export_downloads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "trail_export_downloads_admin_select" ON public.trail_export_downloads;
CREATE POLICY "trail_export_downloads_admin_select"
  ON public.trail_export_downloads FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE INDEX IF NOT EXISTS idx_ted_actor_created
  ON public.trail_export_downloads (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ted_corr_created
  ON public.trail_export_downloads (correlation_id, created_at DESC);