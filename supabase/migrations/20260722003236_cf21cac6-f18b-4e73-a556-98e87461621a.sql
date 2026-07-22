
CREATE TABLE IF NOT EXISTS public.admin_live_thresholds (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  duplicates integer NOT NULL DEFAULT 5,
  latency_ms integer NOT NULL DEFAULT 2000,
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_live_thresholds TO authenticated;
GRANT ALL ON public.admin_live_thresholds TO service_role;

ALTER TABLE public.admin_live_thresholds ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins manage their own live thresholds"
  ON public.admin_live_thresholds
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id AND public.has_role(auth.uid(), 'admin'))
  WITH CHECK (auth.uid() = user_id AND public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER admin_live_thresholds_set_updated_at
  BEFORE UPDATE ON public.admin_live_thresholds
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'admin_sensitive_audit'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_sensitive_audit;
  END IF;
END $$;

ALTER TABLE public.admin_sensitive_audit REPLICA IDENTITY FULL;
