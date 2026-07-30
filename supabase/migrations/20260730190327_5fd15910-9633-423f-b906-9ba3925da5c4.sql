-- 1) Configuração de alertas do cleanup de retenção
CREATE TABLE IF NOT EXISTS public.retention_alert_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  enabled BOOLEAN NOT NULL DEFAULT true,
  slack_webhook_url TEXT,
  email_to TEXT,
  internal_enabled BOOLEAN NOT NULL DEFAULT true,
  min_severity TEXT NOT NULL DEFAULT 'warning',
  cooldown_minutes INTEGER NOT NULL DEFAULT 30,
  group_window_minutes INTEGER NOT NULL DEFAULT 60,
  failure_threshold INTEGER NOT NULL DEFAULT 1,
  admin_base_url TEXT,
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT retention_alert_settings_severity_chk
    CHECK (min_severity IN ('info','warning','error','critical')),
  CONSTRAINT retention_alert_settings_cooldown_chk CHECK (cooldown_minutes BETWEEN 0 AND 1440),
  CONSTRAINT retention_alert_settings_group_chk CHECK (group_window_minutes BETWEEN 5 AND 1440),
  CONSTRAINT retention_alert_settings_threshold_chk CHECK (failure_threshold BETWEEN 1 AND 50)
);

GRANT SELECT, INSERT, UPDATE ON public.retention_alert_settings TO authenticated;
GRANT ALL ON public.retention_alert_settings TO service_role;
ALTER TABLE public.retention_alert_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins manage retention alert settings"
  ON public.retention_alert_settings FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER retention_alert_settings_updated_at
  BEFORE UPDATE ON public.retention_alert_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.retention_alert_settings (id) VALUES ('default')
ON CONFLICT (id) DO NOTHING;

-- 2) Histórico de envios dos alertas
CREATE TABLE IF NOT EXISTS public.retention_alert_dispatches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID,
  correlation_id TEXT NOT NULL,
  group_key TEXT NOT NULL,
  severity TEXT NOT NULL,
  channel TEXT NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1,
  error_summary TEXT,
  ok BOOLEAN NOT NULL DEFAULT false,
  error TEXT,
  suppressed_reason TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS retention_alert_dispatches_group_idx
  ON public.retention_alert_dispatches (group_key, created_at DESC);
CREATE INDEX IF NOT EXISTS retention_alert_dispatches_created_idx
  ON public.retention_alert_dispatches (created_at DESC);

GRANT SELECT ON public.retention_alert_dispatches TO authenticated;
GRANT ALL ON public.retention_alert_dispatches TO service_role;
ALTER TABLE public.retention_alert_dispatches ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins read retention alert dispatches"
  ON public.retention_alert_dispatches FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- 3) Idempotência da reexecução manual
CREATE TABLE IF NOT EXISTS public.retention_rerun_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_key TEXT NOT NULL UNIQUE,
  run_id UUID NOT NULL,
  user_id UUID NOT NULL,
  correlation_id TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS retention_rerun_claims_run_idx
  ON public.retention_rerun_claims (run_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.retention_rerun_claims TO authenticated;
GRANT ALL ON public.retention_rerun_claims TO service_role;
ALTER TABLE public.retention_rerun_claims ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins manage retention rerun claims"
  ON public.retention_rerun_claims FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER retention_rerun_claims_updated_at
  BEFORE UPDATE ON public.retention_rerun_claims
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4) Liga a reexecução manual à execução original
ALTER TABLE public.retention_cleanup_runs
  ADD COLUMN IF NOT EXISTS rerun_of UUID;

CREATE INDEX IF NOT EXISTS retention_cleanup_runs_rerun_of_idx
  ON public.retention_cleanup_runs (rerun_of);