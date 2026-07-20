-- Trilha por operação + threshold configurável de falhas recorrentes + realtime
ALTER TABLE public.webhook_alert_config_audit
  ADD COLUMN IF NOT EXISTS operation_id UUID;
CREATE INDEX IF NOT EXISTS idx_alert_cfg_audit_operation ON public.webhook_alert_config_audit(operation_id);

ALTER TABLE public.webhook_notification_delivery_failures
  ADD COLUMN IF NOT EXISTS operation_id UUID;
CREATE INDEX IF NOT EXISTS idx_notif_fail_operation ON public.webhook_notification_delivery_failures(operation_id);

ALTER TABLE public.webhook_notifications_sent
  ADD COLUMN IF NOT EXISTS operation_id UUID;
CREATE INDEX IF NOT EXISTS idx_notif_sent_operation ON public.webhook_notifications_sent(operation_id);

ALTER TABLE public.webhook_settings
  ADD COLUMN IF NOT EXISTS recurring_failure_threshold INTEGER NOT NULL DEFAULT 3;

-- Realtime para cooldowns/entregas (fallback de polling permanece)
ALTER PUBLICATION supabase_realtime ADD TABLE public.webhook_notifications_sent;
ALTER PUBLICATION supabase_realtime ADD TABLE public.webhook_notification_delivery_failures;