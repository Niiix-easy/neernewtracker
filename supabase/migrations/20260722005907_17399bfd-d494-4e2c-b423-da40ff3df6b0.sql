
CREATE TABLE IF NOT EXISTS public.e2e_test_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  suite text NOT NULL,
  module text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','running','passed','failed','skipped')),
  duration_ms integer,
  logs text,
  screenshot_url text,
  error_message text,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS e2e_test_runs_created_at_idx ON public.e2e_test_runs (created_at DESC);
CREATE INDEX IF NOT EXISTS e2e_test_runs_module_idx ON public.e2e_test_runs (module, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.e2e_test_runs TO authenticated;
GRANT ALL ON public.e2e_test_runs TO service_role;

ALTER TABLE public.e2e_test_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins read e2e runs"
  ON public.e2e_test_runs FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins insert e2e runs"
  ON public.e2e_test_runs FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins update e2e runs"
  ON public.e2e_test_runs FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER e2e_test_runs_updated_at
  BEFORE UPDATE ON public.e2e_test_runs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
