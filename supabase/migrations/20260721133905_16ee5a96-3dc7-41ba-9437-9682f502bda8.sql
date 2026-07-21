-- Jobs de exportação assíncrona do monitor de entregas
CREATE TABLE public.notification_export_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  format text NOT NULL CHECK (format IN ('csv','json')),
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','error')),
  row_count integer NOT NULL DEFAULT 0,
  content text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX notification_export_jobs_user_created_idx
  ON public.notification_export_jobs (user_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_export_jobs TO authenticated;
GRANT ALL ON public.notification_export_jobs TO service_role;

ALTER TABLE public.notification_export_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own_export_jobs_select" ON public.notification_export_jobs
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "own_export_jobs_insert" ON public.notification_export_jobs
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own_export_jobs_update" ON public.notification_export_jobs
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own_export_jobs_delete" ON public.notification_export_jobs
  FOR DELETE TO authenticated USING (auth.uid() = user_id);