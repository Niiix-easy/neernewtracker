
-- =========================================
-- admin_sensitive_audit
-- =========================================
CREATE TABLE public.admin_sensitive_audit (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  action TEXT NOT NULL,
  actor_id UUID NULL,
  actor_email TEXT NULL,
  route TEXT NOT NULL DEFAULT '',
  target TEXT NULL,
  details TEXT NULL,
  payload JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, DELETE ON public.admin_sensitive_audit TO authenticated;
GRANT ALL ON public.admin_sensitive_audit TO service_role;

ALTER TABLE public.admin_sensitive_audit ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can read sensitive audit"
  ON public.admin_sensitive_audit FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can insert sensitive audit"
  ON public.admin_sensitive_audit FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete sensitive audit"
  ON public.admin_sensitive_audit FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE INDEX idx_admin_sensitive_audit_created_at ON public.admin_sensitive_audit (created_at DESC);
CREATE INDEX idx_admin_sensitive_audit_target ON public.admin_sensitive_audit (target);
CREATE INDEX idx_admin_sensitive_audit_actor_email ON public.admin_sensitive_audit (actor_email);

-- =========================================
-- api_status_history
-- =========================================
CREATE TABLE public.api_status_history (
  id BIGSERIAL PRIMARY KEY,
  integration_key TEXT NOT NULL,
  status TEXT NOT NULL,
  latency_ms INTEGER NULL,
  detail TEXT NULL,
  ts TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, DELETE ON public.api_status_history TO authenticated;
GRANT ALL ON public.api_status_history TO service_role;

ALTER TABLE public.api_status_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can read api history"
  ON public.api_status_history FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can insert api history"
  ON public.api_status_history FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete api history"
  ON public.api_status_history FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE INDEX idx_api_status_history_key_ts ON public.api_status_history (integration_key, ts DESC);
CREATE INDEX idx_api_status_history_ts ON public.api_status_history (ts DESC);
