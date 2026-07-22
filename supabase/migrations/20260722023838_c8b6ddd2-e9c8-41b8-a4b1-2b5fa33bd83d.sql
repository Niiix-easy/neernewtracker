CREATE TABLE public.marketplace_maintenance_windows (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  connection_id UUID NOT NULL REFERENCES public.marketplace_connections(id) ON DELETE CASCADE,
  starts_at TIMESTAMP WITH TIME ZONE NOT NULL,
  ends_at TIMESTAMP WITH TIME ZONE NOT NULL,
  reason TEXT,
  suppress_alerts BOOLEAN NOT NULL DEFAULT true,
  suppress_retries BOOLEAN NOT NULL DEFAULT true,
  created_by UUID,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);
CREATE INDEX idx_mmw_connection_window ON public.marketplace_maintenance_windows(connection_id, starts_at, ends_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_maintenance_windows TO authenticated;
GRANT ALL ON public.marketplace_maintenance_windows TO service_role;
ALTER TABLE public.marketplace_maintenance_windows ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins manage maintenance windows"
  ON public.marketplace_maintenance_windows FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER trg_mmw_updated_at BEFORE UPDATE ON public.marketplace_maintenance_windows
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();