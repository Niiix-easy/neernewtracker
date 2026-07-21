
-- 1) Colunas por regra: intervalo do cron e próximo agendamento
ALTER TABLE public.marketplace_sales_alert_rules
  ADD COLUMN IF NOT EXISTS check_interval_minutes integer NOT NULL DEFAULT 1440,
  ADD COLUMN IF NOT EXISTS last_evaluated_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_run_at timestamptz;

-- 2) Preferências de notificação por usuário
CREATE TABLE IF NOT EXISTS public.user_notification_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE UNIQUE,
  email_enabled boolean NOT NULL DEFAULT false,
  email_address text,
  push_enabled boolean NOT NULL DEFAULT false,
  slack_enabled boolean NOT NULL DEFAULT true,
  max_per_day integer NOT NULL DEFAULT 20,
  min_gap_minutes integer NOT NULL DEFAULT 30,
  quiet_hours_start smallint,
  quiet_hours_end smallint,
  timezone text NOT NULL DEFAULT 'America/Sao_Paulo',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_notification_preferences TO authenticated;
GRANT ALL ON public.user_notification_preferences TO service_role;

ALTER TABLE public.user_notification_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own notif prefs"
  ON public.user_notification_preferences FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TRIGGER trg_user_notification_preferences_updated
  BEFORE UPDATE ON public.user_notification_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3) Templates de mensagens de alerta (por usuário; sem linha = default embutido)
CREATE TABLE IF NOT EXISTS public.alert_message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email','slack','push')),
  kind text NOT NULL DEFAULT 'sales_drop',
  subject text,
  body_template text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, channel, kind)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.alert_message_templates TO authenticated;
GRANT ALL ON public.alert_message_templates TO service_role;

ALTER TABLE public.alert_message_templates ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own alert templates"
  ON public.alert_message_templates FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TRIGGER trg_alert_message_templates_updated
  BEFORE UPDATE ON public.alert_message_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4) Contador diário de notificações enviadas (para respeitar max_per_day)
CREATE TABLE IF NOT EXISTS public.user_notification_send_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel text NOT NULL,
  kind text NOT NULL DEFAULT 'sales_drop',
  sent_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_notif_send_log_user_time
  ON public.user_notification_send_log (user_id, sent_at DESC);

GRANT SELECT, INSERT, DELETE ON public.user_notification_send_log TO authenticated;
GRANT ALL ON public.user_notification_send_log TO service_role;

ALTER TABLE public.user_notification_send_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own notif send log"
  ON public.user_notification_send_log FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Service role manages notif send log"
  ON public.user_notification_send_log FOR ALL
  TO service_role USING (true) WITH CHECK (true);
