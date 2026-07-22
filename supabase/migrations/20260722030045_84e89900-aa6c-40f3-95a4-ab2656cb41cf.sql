ALTER TABLE public.admin_export_jobs REPLICA IDENTITY FULL;
DO $$
BEGIN
  BEGIN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_export_jobs';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;