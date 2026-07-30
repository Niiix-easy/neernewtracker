-- ============ Trilha de auditoria dos alertas de retenção ============
CREATE TABLE public.retention_alert_audit (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  actor_id UUID NOT NULL,
  actor_email TEXT,
  action TEXT NOT NULL,
  correlation_id TEXT,
  channel TEXT,
  target_ids TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  details TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_retention_alert_audit_created ON public.retention_alert_audit (created_at DESC);
CREATE INDEX idx_retention_alert_audit_corr ON public.retention_alert_audit (correlation_id);
CREATE INDEX idx_retention_alert_audit_action ON public.retention_alert_audit (action);

GRANT SELECT, INSERT ON public.retention_alert_audit TO authenticated;
GRANT ALL ON public.retention_alert_audit TO service_role;

ALTER TABLE public.retention_alert_audit ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins read retention alert audit"
  ON public.retention_alert_audit FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins insert retention alert audit"
  ON public.retention_alert_audit FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin') AND actor_id = auth.uid());

CREATE TRIGGER trg_retention_alert_audit_updated
  BEFORE UPDATE ON public.retention_alert_audit
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============ Preferências de notificação do re-scan de segurança ============
CREATE TABLE public.security_rescan_notify_prefs (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE,
  slack_enabled BOOLEAN NOT NULL DEFAULT false,
  slack_webhook_url TEXT,
  email_enabled BOOLEAN NOT NULL DEFAULT false,
  email_address TEXT,
  internal_enabled BOOLEAN NOT NULL DEFAULT true,
  min_severity TEXT NOT NULL DEFAULT 'warn',
  frequency TEXT NOT NULL DEFAULT 'immediate',
  quiet_hours_start SMALLINT,
  quiet_hours_end SMALLINT,
  quiet_days SMALLINT[] NOT NULL DEFAULT '{}'::SMALLINT[],
  timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
  last_notified_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.security_rescan_notify_prefs TO authenticated;
GRANT ALL ON public.security_rescan_notify_prefs TO service_role;

ALTER TABLE public.security_rescan_notify_prefs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own rescan notify prefs"
  ON public.security_rescan_notify_prefs FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE TRIGGER trg_security_rescan_notify_prefs_updated
  BEFORE UPDATE ON public.security_rescan_notify_prefs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();