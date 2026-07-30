ALTER TABLE public.security_exceptions
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS notes_updated_by uuid,
  ADD COLUMN IF NOT EXISTS notes_updated_at timestamptz;

CREATE TABLE IF NOT EXISTS public.security_notify_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  correlation_id text NOT NULL,
  kind text NOT NULL,
  channel text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempt integer NOT NULL DEFAULT 1,
  http_status integer,
  error text,
  target text,
  internal_ids text[] NOT NULL DEFAULT '{}',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  replay_of uuid,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sec_notify_deliveries_corr ON public.security_notify_deliveries (correlation_id);
CREATE INDEX IF NOT EXISTS idx_sec_notify_deliveries_created ON public.security_notify_deliveries (created_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.security_notify_deliveries TO authenticated;
GRANT ALL ON public.security_notify_deliveries TO service_role;
ALTER TABLE public.security_notify_deliveries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view security notify deliveries"
  ON public.security_notify_deliveries FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can insert security notify deliveries"
  ON public.security_notify_deliveries FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can update security notify deliveries"
  ON public.security_notify_deliveries FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER trg_sec_notify_deliveries_updated_at
  BEFORE UPDATE ON public.security_notify_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.security_baseline_ref (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid REFERENCES public.security_scan_runs(id) ON DELETE SET NULL,
  correlation_id text,
  mode text NOT NULL DEFAULT 'latest',
  note text,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.security_baseline_ref TO authenticated;
GRANT ALL ON public.security_baseline_ref TO service_role;
ALTER TABLE public.security_baseline_ref ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view baseline ref"
  ON public.security_baseline_ref FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can insert baseline ref"
  ON public.security_baseline_ref FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can update baseline ref"
  ON public.security_baseline_ref FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER trg_sec_baseline_ref_updated_at
  BEFORE UPDATE ON public.security_baseline_ref
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();