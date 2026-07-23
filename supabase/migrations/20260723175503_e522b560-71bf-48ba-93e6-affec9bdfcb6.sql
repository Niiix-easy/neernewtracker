
-- 1) Janelas promocionais de plano gratuito
CREATE TABLE public.promotional_free_windows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_slug TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  reason TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT promotional_free_windows_range_valid CHECK (ends_at > starts_at)
);

GRANT SELECT ON public.promotional_free_windows TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.promotional_free_windows TO authenticated;
GRANT ALL ON public.promotional_free_windows TO service_role;

ALTER TABLE public.promotional_free_windows ENABLE ROW LEVEL SECURITY;

-- Visíveis publicamente apenas quando ativas E dentro da janela
CREATE POLICY "public read active windows"
  ON public.promotional_free_windows FOR SELECT
  USING (active AND now() BETWEEN starts_at AND ends_at);

CREATE POLICY "admin read all"
  ON public.promotional_free_windows FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admin insert"
  ON public.promotional_free_windows FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admin update"
  ON public.promotional_free_windows FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admin delete"
  ON public.promotional_free_windows FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER promotional_free_windows_updated_at
  BEFORE UPDATE ON public.promotional_free_windows
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX idx_promotional_free_windows_active_range
  ON public.promotional_free_windows (active, starts_at, ends_at);

-- 2) Trilha de download offline: novos status e colunas
ALTER TABLE public.export_audit_log
  ADD COLUMN IF NOT EXISTS pages_delivered INTEGER,
  ADD COLUMN IF NOT EXISTS pages_expected INTEGER,
  ADD COLUMN IF NOT EXISTS resumed_from_offset INTEGER,
  ADD COLUMN IF NOT EXISTS phase TEXT;

COMMENT ON COLUMN public.export_audit_log.phase IS
  'offline_started | offline_resumed | offline_canceled | offline_completed | offline_failed | sha_mismatch';

-- 3) Categoria em alert_destinations
ALTER TABLE public.alert_destinations
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'security';

CREATE INDEX IF NOT EXISTS idx_alert_destinations_category
  ON public.alert_destinations (category, enabled);

-- 4) Marcar planos gratuitos existentes como inativos (não removem assinaturas)
UPDATE public.subscription_plans
  SET active = false
  WHERE price_cents = 0 AND active = true;
