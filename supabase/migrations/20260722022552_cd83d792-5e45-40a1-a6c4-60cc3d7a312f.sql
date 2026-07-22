
ALTER TABLE public.marketplace_connections
  ADD COLUMN IF NOT EXISTS auto_sync_paused boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_sync_paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS auto_sync_paused_reason text,
  ADD COLUMN IF NOT EXISTS auto_sync_paused_by uuid;

CREATE TABLE IF NOT EXISTS public.marketplace_sync_alert_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL,
  category text NOT NULL CHECK (category IN ('auth','rate_limit','timeout','validation','network','other','any')),
  threshold_24h integer NOT NULL DEFAULT 5 CHECK (threshold_24h >= 0 AND threshold_24h <= 10000),
  min_severity text NOT NULL DEFAULT 'warn' CHECK (min_severity IN ('info','warn','error','critical')),
  slack_webhook_url text,
  email_to text,
  enabled boolean NOT NULL DEFAULT true,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, category)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_sync_alert_configs TO authenticated;
GRANT ALL ON public.marketplace_sync_alert_configs TO service_role;

ALTER TABLE public.marketplace_sync_alert_configs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins_manage_marketplace_alert_configs"
  ON public.marketplace_sync_alert_configs
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP TRIGGER IF EXISTS trg_marketplace_alert_configs_updated_at ON public.marketplace_sync_alert_configs;
CREATE TRIGGER trg_marketplace_alert_configs_updated_at
  BEFORE UPDATE ON public.marketplace_sync_alert_configs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
