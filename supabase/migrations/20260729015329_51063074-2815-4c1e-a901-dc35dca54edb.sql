-- 1) Privilégios de export assinado ------------------------------------
CREATE TABLE public.export_privileges (
  user_id UUID NOT NULL PRIMARY KEY,
  can_export BOOLEAN NOT NULL DEFAULT true,
  can_batch BOOLEAN NOT NULL DEFAULT false,
  max_rows INTEGER NOT NULL DEFAULT 5000,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.export_privileges TO authenticated;
GRANT ALL ON public.export_privileges TO service_role;

ALTER TABLE public.export_privileges ENABLE ROW LEVEL SECURITY;

CREATE POLICY "export_privileges_select_self_or_admin"
  ON public.export_privileges FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "export_privileges_admin_insert"
  ON public.export_privileges FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "export_privileges_admin_update"
  ON public.export_privileges FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "export_privileges_admin_delete"
  ON public.export_privileges FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER export_privileges_set_updated_at
  BEFORE UPDATE ON public.export_privileges
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.can_signed_export(_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(_user_id, 'admin')
      OR EXISTS (
           SELECT 1 FROM public.export_privileges p
           WHERE p.user_id = _user_id AND p.can_export
         );
$$;

CREATE OR REPLACE FUNCTION public.can_batch_export(_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(_user_id, 'admin')
      OR EXISTS (
           SELECT 1 FROM public.export_privileges p
           WHERE p.user_id = _user_id AND p.can_export AND p.can_batch
         );
$$;

-- 2) Checkpoints de download retomável ----------------------------------
CREATE TABLE public.export_checkpoints (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL,
  export_key TEXT NOT NULL,
  jti TEXT,
  format TEXT NOT NULL DEFAULT 'csv',
  correlation_ids TEXT[] NOT NULL DEFAULT '{}',
  filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  cursor_created_at TIMESTAMPTZ,
  cursor_id UUID,
  cursor_table TEXT NOT NULL DEFAULT 'notification_attempt_log',
  rows_emitted INTEGER NOT NULL DEFAULT 0,
  bytes_emitted BIGINT NOT NULL DEFAULT 0,
  estimated_rows INTEGER,
  estimated_bytes BIGINT,
  status TEXT NOT NULL DEFAULT 'running',
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, export_key)
);

CREATE INDEX idx_export_checkpoints_user_updated
  ON public.export_checkpoints (user_id, updated_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.export_checkpoints TO authenticated;
GRANT ALL ON public.export_checkpoints TO service_role;

ALTER TABLE public.export_checkpoints ENABLE ROW LEVEL SECURITY;

CREATE POLICY "export_checkpoints_select_own_or_admin"
  ON public.export_checkpoints FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "export_checkpoints_delete_own_or_admin"
  ON public.export_checkpoints FOR DELETE TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER export_checkpoints_set_updated_at
  BEFORE UPDATE ON public.export_checkpoints
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3) Entrega de alertas: tentativas + dead letter -----------------------
CREATE TABLE public.alert_delivery_attempts (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  integration_key TEXT NOT NULL,
  channel TEXT NOT NULL,
  metric TEXT,
  correlation_id TEXT,
  attempt_no INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,
  http_status INTEGER,
  latency_ms INTEGER,
  backoff_ms INTEGER,
  next_attempt_at TIMESTAMPTZ,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_alert_delivery_attempts_created
  ON public.alert_delivery_attempts (created_at DESC);
CREATE INDEX idx_alert_delivery_attempts_channel
  ON public.alert_delivery_attempts (channel, status, created_at DESC);

GRANT SELECT ON public.alert_delivery_attempts TO authenticated;
GRANT ALL ON public.alert_delivery_attempts TO service_role;

ALTER TABLE public.alert_delivery_attempts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "alert_delivery_attempts_admin_select"
  ON public.alert_delivery_attempts FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.alert_dead_letters (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  integration_key TEXT NOT NULL,
  channel TEXT NOT NULL,
  metric TEXT,
  correlation_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  resolved_at TIMESTAMPTZ,
  resolved_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_alert_dead_letters_status
  ON public.alert_dead_letters (status, created_at DESC);

GRANT SELECT, UPDATE ON public.alert_dead_letters TO authenticated;
GRANT ALL ON public.alert_dead_letters TO service_role;

ALTER TABLE public.alert_dead_letters ENABLE ROW LEVEL SECURITY;

CREATE POLICY "alert_dead_letters_admin_select"
  ON public.alert_dead_letters FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "alert_dead_letters_admin_update"
  ON public.alert_dead_letters FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER alert_dead_letters_set_updated_at
  BEFORE UPDATE ON public.alert_dead_letters
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();