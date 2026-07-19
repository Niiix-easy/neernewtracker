-- =========================================================
-- Audit log de replays por correlationId
-- =========================================================
CREATE TABLE public.webhook_replay_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  correlation_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  failed_id TEXT,
  idempotency_key TEXT,
  actor_user_id UUID,
  actor_email TEXT,
  actor_via TEXT NOT NULL DEFAULT 'admin_replay',
  source TEXT NOT NULL DEFAULT 'admin_ui',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status TEXT,
  http_status INTEGER,
  duration_ms INTEGER,
  error TEXT,
  result_detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_replay_audit_correlation ON public.webhook_replay_audit(correlation_id);
CREATE INDEX idx_replay_audit_started_at ON public.webhook_replay_audit(started_at DESC);
CREATE INDEX idx_replay_audit_provider ON public.webhook_replay_audit(provider);
CREATE INDEX idx_replay_audit_status ON public.webhook_replay_audit(status);

GRANT SELECT ON public.webhook_replay_audit TO authenticated;
GRANT ALL ON public.webhook_replay_audit TO service_role;

ALTER TABLE public.webhook_replay_audit ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read replay audit"
  ON public.webhook_replay_audit
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- =========================================================
-- Regras de alerta por provider/IP + severidade
-- =========================================================
CREATE TABLE public.webhook_alert_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('hmac_invalid','persist_error','duplicate','rate_limited')),
  provider TEXT,
  ip TEXT,
  threshold INTEGER NOT NULL CHECK (threshold >= 1 AND threshold <= 10000),
  window_min INTEGER NOT NULL DEFAULT 15 CHECK (window_min >= 1 AND window_min <= 1440),
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info','warning','critical')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  notify_slack BOOLEAN NOT NULL DEFAULT TRUE,
  notify_email BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_alert_rules_kind ON public.webhook_alert_rules(kind) WHERE enabled;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.webhook_alert_rules TO authenticated;
GRANT ALL ON public.webhook_alert_rules TO service_role;

ALTER TABLE public.webhook_alert_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read alert rules"
  ON public.webhook_alert_rules FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admins insert alert rules"
  ON public.webhook_alert_rules FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admins update alert rules"
  ON public.webhook_alert_rules FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admins delete alert rules"
  ON public.webhook_alert_rules FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$;

CREATE TRIGGER trg_alert_rules_updated_at
  BEFORE UPDATE ON public.webhook_alert_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- Config de notificação — Slack + Email
-- Adicionadas ao singleton webhook_settings
-- =========================================================
ALTER TABLE public.webhook_settings
  ADD COLUMN IF NOT EXISTS notifications_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS slack_webhook_url TEXT,
  ADD COLUMN IF NOT EXISTS email_recipients TEXT[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS min_severity TEXT NOT NULL DEFAULT 'warning' CHECK (min_severity IN ('info','warning','critical')),
  ADD COLUMN IF NOT EXISTS notification_cooldown_min INTEGER NOT NULL DEFAULT 10 CHECK (notification_cooldown_min >= 1 AND notification_cooldown_min <= 1440);

-- Histórico de notificações enviadas (para cooldown/auditoria)
CREATE TABLE public.webhook_notifications_sent (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id UUID REFERENCES public.webhook_alert_rules(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  provider TEXT,
  ip TEXT,
  severity TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('slack','email')),
  status TEXT NOT NULL CHECK (status IN ('sent','failed','skipped_cooldown','skipped_disabled')),
  message TEXT,
  count_in_window INTEGER,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_notif_sent_sent_at ON public.webhook_notifications_sent(sent_at DESC);
CREATE INDEX idx_notif_sent_key ON public.webhook_notifications_sent(kind, provider, ip, channel, sent_at DESC);

GRANT SELECT ON public.webhook_notifications_sent TO authenticated;
GRANT ALL ON public.webhook_notifications_sent TO service_role;

ALTER TABLE public.webhook_notifications_sent ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read notifications sent"
  ON public.webhook_notifications_sent FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));