
CREATE TABLE public.fiscal_test_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  environment text NOT NULL,
  endpoint text NOT NULL,
  status_code integer,
  ok boolean NOT NULL DEFAULT false,
  latency_ms integer,
  detail text,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON public.fiscal_test_logs TO authenticated;
GRANT ALL ON public.fiscal_test_logs TO service_role;

ALTER TABLE public.fiscal_test_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read fiscal_test_logs" ON public.fiscal_test_logs
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admins insert fiscal_test_logs" ON public.fiscal_test_logs
  FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE INDEX fiscal_test_logs_created_at_idx ON public.fiscal_test_logs (created_at DESC);
