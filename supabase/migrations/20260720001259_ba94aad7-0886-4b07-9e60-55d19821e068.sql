CREATE TABLE public.webhook_alert_config_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id uuid,
  actor_user_id uuid,
  actor_email text,
  actor_ip text,
  actor_user_agent text,
  kind text,
  provider text,
  target_ip text,
  severity text,
  before_json jsonb,
  after_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_alert_config_audit_created_at_idx ON public.webhook_alert_config_audit (created_at DESC);
CREATE INDEX webhook_alert_config_audit_entity_idx ON public.webhook_alert_config_audit (entity, action);

GRANT SELECT ON public.webhook_alert_config_audit TO authenticated;
GRANT ALL ON public.webhook_alert_config_audit TO service_role;

ALTER TABLE public.webhook_alert_config_audit ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view alert config audit"
  ON public.webhook_alert_config_audit FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Failure log for Slack/Email deliveries with retry attempts.
CREATE TABLE public.webhook_notification_delivery_failures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid,
  kind text NOT NULL,
  provider text,
  ip text,
  channel text NOT NULL,
  attempts int NOT NULL DEFAULT 1,
  last_error text,
  first_failed_at timestamptz NOT NULL DEFAULT now(),
  last_failed_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX wh_notif_deliv_fail_last_idx ON public.webhook_notification_delivery_failures (last_failed_at DESC);

GRANT SELECT ON public.webhook_notification_delivery_failures TO authenticated;
GRANT ALL ON public.webhook_notification_delivery_failures TO service_role;
ALTER TABLE public.webhook_notification_delivery_failures ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view delivery failures"
  ON public.webhook_notification_delivery_failures FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Unique index preventing duplicate alert rules (same kind/provider/ip).
-- COALESCE with sentinel keeps NULLs treated equivalently.
CREATE UNIQUE INDEX IF NOT EXISTS webhook_alert_rules_unique_target
  ON public.webhook_alert_rules (kind, COALESCE(provider, ''), COALESCE(ip, ''));
