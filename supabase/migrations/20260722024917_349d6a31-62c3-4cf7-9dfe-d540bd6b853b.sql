
CREATE TABLE IF NOT EXISTS public.admin_export_jobs (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  connection_id UUID NULL,
  kind TEXT NOT NULL CHECK (kind IN ('timeline','audit')),
  format TEXT NOT NULL CHECK (format IN ('csv','json')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  params JSONB NOT NULL DEFAULT '{}'::jsonb,
  row_count INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  content TEXT NULL,
  error_message TEXT NULL,
  filename TEXT NOT NULL,
  started_at TIMESTAMPTZ NULL,
  finished_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_export_jobs_user_created_idx
  ON public.admin_export_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS admin_export_jobs_status_idx
  ON public.admin_export_jobs (status);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_export_jobs TO authenticated;
GRANT ALL ON public.admin_export_jobs TO service_role;

ALTER TABLE public.admin_export_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admin_export_jobs_admin_select"
  ON public.admin_export_jobs FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admin_export_jobs_admin_insert"
  ON public.admin_export_jobs FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin') AND auth.uid() = user_id);

CREATE POLICY "admin_export_jobs_admin_update"
  ON public.admin_export_jobs FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admin_export_jobs_admin_delete"
  ON public.admin_export_jobs FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

DROP TRIGGER IF EXISTS admin_export_jobs_set_updated_at ON public.admin_export_jobs;
CREATE TRIGGER admin_export_jobs_set_updated_at
  BEFORE UPDATE ON public.admin_export_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
