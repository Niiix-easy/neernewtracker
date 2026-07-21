CREATE TABLE public.marketplace_sales_alert_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  connection_id UUID REFERENCES public.marketplace_connections(id) ON DELETE CASCADE,
  threshold_pct NUMERIC(5,2) NOT NULL DEFAULT 30,
  window_days INTEGER NOT NULL DEFAULT 7,
  enabled BOOLEAN NOT NULL DEFAULT true,
  last_notified_at TIMESTAMPTZ,
  last_drop_pct NUMERIC(5,2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_msar_user ON public.marketplace_sales_alert_rules(user_id);
CREATE INDEX idx_msar_platform ON public.marketplace_sales_alert_rules(user_id, platform);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_sales_alert_rules TO authenticated;
GRANT ALL ON public.marketplace_sales_alert_rules TO service_role;

ALTER TABLE public.marketplace_sales_alert_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own_alert_rules_all" ON public.marketplace_sales_alert_rules
  FOR ALL TO authenticated
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'))
  WITH CHECK (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER trg_msar_updated_at
  BEFORE UPDATE ON public.marketplace_sales_alert_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();