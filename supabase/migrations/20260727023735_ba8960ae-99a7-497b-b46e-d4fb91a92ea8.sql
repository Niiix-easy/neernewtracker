CREATE TABLE public.export_job_records (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  audit_id uuid REFERENCES public.export_audit_log(id) ON DELETE CASCADE,
  correlation_id text NOT NULL,
  job_id text NOT NULL,
  job_status text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  error_message text,
  job_started_at timestamptz,
  job_finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX export_job_records_correlation_idx ON public.export_job_records (correlation_id, created_at DESC);
CREATE INDEX export_job_records_user_idx ON public.export_job_records (user_id, created_at DESC);

GRANT SELECT, INSERT, DELETE ON public.export_job_records TO authenticated;
GRANT ALL ON public.export_job_records TO service_role;

ALTER TABLE public.export_job_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "export_job_records_select_own"
  ON public.export_job_records FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "export_job_records_insert_own"
  ON public.export_job_records FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "export_job_records_delete_own"
  ON public.export_job_records FOR DELETE TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));