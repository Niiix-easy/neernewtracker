-- 1) Simulação + fila de reenvio dos alertas de retenção
ALTER TABLE public.retention_alert_dispatches
  ADD COLUMN IF NOT EXISTS simulated boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS attempt_no integer NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS public.retention_alert_retry_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_id uuid,
  run_id uuid,
  correlation_id text NOT NULL,
  group_key text NOT NULL DEFAULT '',
  channel text NOT NULL,
  severity text NOT NULL DEFAULT 'error',
  subject text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempt_no integer NOT NULL DEFAULT 1,
  max_attempts integer NOT NULL DEFAULT 5,
  status text NOT NULL DEFAULT 'pending',
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  backoff_ms integer NOT NULL DEFAULT 0,
  last_error text,
  simulated boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.retention_alert_retry_queue TO authenticated;
GRANT ALL ON public.retention_alert_retry_queue TO service_role;
ALTER TABLE public.retention_alert_retry_queue ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins manage retention alert retries" ON public.retention_alert_retry_queue
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));
CREATE INDEX IF NOT EXISTS idx_ret_alert_retry_pending
  ON public.retention_alert_retry_queue (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_ret_alert_retry_cid
  ON public.retention_alert_retry_queue (correlation_id);
CREATE TRIGGER trg_ret_alert_retry_updated
  BEFORE UPDATE ON public.retention_alert_retry_queue
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2) Central de jobs de exportação assíncrona do histórico de retenção
CREATE TABLE IF NOT EXISTS public.retention_export_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  correlation_id text NOT NULL,
  format text NOT NULL DEFAULT 'csv',
  scope text NOT NULL DEFAULT 'runs',
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued',
  rows_count integer NOT NULL DEFAULT 0,
  pages integer NOT NULL DEFAULT 0,
  size_bytes integer NOT NULL DEFAULT 0,
  filename text,
  content text,
  content_sha256 text,
  download_count integer NOT NULL DEFAULT 0,
  last_download_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.retention_export_jobs TO authenticated;
GRANT ALL ON public.retention_export_jobs TO service_role;
ALTER TABLE public.retention_export_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "owner or admin reads retention export jobs" ON public.retention_export_jobs
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "owner writes retention export jobs" ON public.retention_export_jobs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY "owner or admin updates retention export jobs" ON public.retention_export_jobs
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "owner or admin deletes retention export jobs" ON public.retention_export_jobs
  FOR DELETE TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::app_role));
CREATE INDEX IF NOT EXISTS idx_ret_export_jobs_user ON public.retention_export_jobs (user_id, created_at DESC);
CREATE TRIGGER trg_ret_export_jobs_updated
  BEFORE UPDATE ON public.retention_export_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3) Presets de filtros salvos/compartilháveis
CREATE TABLE IF NOT EXISTS public.admin_filter_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  name text NOT NULL,
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  owner_user_id uuid NOT NULL,
  shared boolean NOT NULL DEFAULT false,
  share_token text UNIQUE,
  use_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_filter_presets TO authenticated;
GRANT ALL ON public.admin_filter_presets TO service_role;
ALTER TABLE public.admin_filter_presets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "owner or shared reads presets" ON public.admin_filter_presets
  FOR SELECT TO authenticated
  USING (owner_user_id = auth.uid() OR shared OR public.has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "owner creates presets" ON public.admin_filter_presets
  FOR INSERT TO authenticated
  WITH CHECK (owner_user_id = auth.uid());
CREATE POLICY "owner updates presets" ON public.admin_filter_presets
  FOR UPDATE TO authenticated
  USING (owner_user_id = auth.uid())
  WITH CHECK (owner_user_id = auth.uid());
CREATE POLICY "owner deletes presets" ON public.admin_filter_presets
  FOR DELETE TO authenticated
  USING (owner_user_id = auth.uid());
CREATE INDEX IF NOT EXISTS idx_admin_presets_scope ON public.admin_filter_presets (scope, created_at DESC);
CREATE TRIGGER trg_admin_presets_updated
  BEFORE UPDATE ON public.admin_filter_presets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4) Exceções de segurança documentadas
CREATE TABLE IF NOT EXISTS public.security_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scanner_name text NOT NULL,
  internal_id text NOT NULL,
  finding_name text,
  rationale text NOT NULL,
  migration_path text,
  migration_url text,
  active boolean NOT NULL DEFAULT true,
  decided_by uuid,
  decided_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scanner_name, internal_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.security_exceptions TO authenticated;
GRANT ALL ON public.security_exceptions TO service_role;
ALTER TABLE public.security_exceptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins manage security exceptions" ON public.security_exceptions
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));
CREATE TRIGGER trg_security_exceptions_updated
  BEFORE UPDATE ON public.security_exceptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5) Linha de base (allowlist de internal_ids corrigidos) + avisos de novos achados
CREATE TABLE IF NOT EXISTS public.security_finding_baseline (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scanner_name text NOT NULL,
  internal_id text NOT NULL,
  state text NOT NULL DEFAULT 'fixed',
  note text,
  migration_path text,
  recorded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scanner_name, internal_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.security_finding_baseline TO authenticated;
GRANT ALL ON public.security_finding_baseline TO service_role;
ALTER TABLE public.security_finding_baseline ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins manage security baseline" ON public.security_finding_baseline
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));
CREATE TRIGGER trg_security_baseline_updated
  BEFORE UPDATE ON public.security_finding_baseline
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.security_new_finding_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scanner_name text NOT NULL,
  internal_id text NOT NULL,
  finding_name text,
  severity text NOT NULL DEFAULT 'warn',
  correlation_id text NOT NULL,
  channels jsonb NOT NULL DEFAULT '[]'::jsonb,
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.security_new_finding_alerts TO authenticated;
GRANT ALL ON public.security_new_finding_alerts TO service_role;
ALTER TABLE public.security_new_finding_alerts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins manage security new finding alerts" ON public.security_new_finding_alerts
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));
CREATE INDEX IF NOT EXISTS idx_sec_new_alerts_created ON public.security_new_finding_alerts (created_at DESC);
CREATE TRIGGER trg_sec_new_alerts_updated
  BEFORE UPDATE ON public.security_new_finding_alerts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
