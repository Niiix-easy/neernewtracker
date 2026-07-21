
-- 1) Configuração fiscal (Focus NFe) por workspace/admin
CREATE TABLE public.fiscal_config (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'focus_nfe',
  environment TEXT NOT NULL DEFAULT 'homologacao' CHECK (environment IN ('homologacao','producao')),
  cnpj TEXT,
  razao_social TEXT,
  certificate_uploaded BOOLEAN NOT NULL DEFAULT false,
  certificate_expires_at TIMESTAMPTZ,
  last_test_at TIMESTAMPTZ,
  last_test_status TEXT,
  last_test_detail TEXT,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fiscal_config TO authenticated;
GRANT ALL ON public.fiscal_config TO service_role;
ALTER TABLE public.fiscal_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin manage fiscal_config" ON public.fiscal_config
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'admin'))
  WITH CHECK (public.has_role(auth.uid(),'admin'));
CREATE TRIGGER trg_fiscal_config_updated BEFORE UPDATE ON public.fiscal_config
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2) Histórico de documentos fiscais emitidos / sincronizados
CREATE TABLE public.fiscal_documents (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'focus_nfe',
  ref TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('nfe','nfce','nfse')),
  status TEXT NOT NULL,
  numero TEXT,
  serie TEXT,
  chave TEXT,
  valor_total NUMERIC,
  environment TEXT NOT NULL DEFAULT 'homologacao',
  payload JSONB,
  response JSONB,
  error TEXT,
  synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, ref)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fiscal_documents TO authenticated;
GRANT ALL ON public.fiscal_documents TO service_role;
ALTER TABLE public.fiscal_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin read fiscal_documents" ON public.fiscal_documents
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(),'admin'));
CREATE POLICY "admin write fiscal_documents" ON public.fiscal_documents
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'admin'))
  WITH CHECK (public.has_role(auth.uid(),'admin'));
CREATE TRIGGER trg_fiscal_documents_updated BEFORE UPDATE ON public.fiscal_documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE INDEX idx_fiscal_documents_created ON public.fiscal_documents (created_at DESC);
CREATE INDEX idx_fiscal_documents_status ON public.fiscal_documents (status);

-- 3) Configuração de retenção/cleanup (chave única = 'default')
CREATE TABLE public.retention_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  delivery_attempts_days INTEGER NOT NULL DEFAULT 60 CHECK (delivery_attempts_days BETWEEN 7 AND 730),
  audit_days INTEGER NOT NULL DEFAULT 180 CHECK (audit_days BETWEEN 30 AND 1095),
  export_jobs_days INTEGER NOT NULL DEFAULT 14 CHECK (export_jobs_days BETWEEN 1 AND 180),
  fiscal_documents_days INTEGER NOT NULL DEFAULT 365 CHECK (fiscal_documents_days BETWEEN 30 AND 1825),
  enabled BOOLEAN NOT NULL DEFAULT true,
  last_run_at TIMESTAMPTZ,
  last_run_summary JSONB,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.retention_settings TO authenticated;
GRANT ALL ON public.retention_settings TO service_role;
ALTER TABLE public.retention_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin manage retention" ON public.retention_settings
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'admin'))
  WITH CHECK (public.has_role(auth.uid(),'admin'));
CREATE TRIGGER trg_retention_updated BEFORE UPDATE ON public.retention_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
INSERT INTO public.retention_settings (id) VALUES ('default') ON CONFLICT DO NOTHING;

-- 4) Estender notification_export_jobs com controle de cancelamento e progresso
ALTER TABLE public.notification_export_jobs
  ADD COLUMN IF NOT EXISTS canceled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS progress INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total INTEGER,
  ADD COLUMN IF NOT EXISTS error_stack TEXT;
