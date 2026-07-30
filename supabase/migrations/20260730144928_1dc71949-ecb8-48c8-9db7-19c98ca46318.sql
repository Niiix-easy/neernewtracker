-- =========================================================
-- MÓDULO 1: limites de alerta por perfil e canal
-- =========================================================
CREATE TABLE IF NOT EXISTS public.alert_threshold_profiles (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  profile TEXT NOT NULL CHECK (profile IN ('admin','privilege','none')),
  channel TEXT NOT NULL CHECK (channel IN ('webhook','email')),
  rate_limited_pct NUMERIC NOT NULL DEFAULT 10,
  truncated_pct NUMERIC NOT NULL DEFAULT 15,
  streaming_failures INTEGER NOT NULL DEFAULT 3,
  window_minutes INTEGER NOT NULL DEFAULT 60,
  min_volume INTEGER NOT NULL DEFAULT 10,
  enabled BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (profile, channel)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.alert_threshold_profiles TO authenticated;
GRANT ALL ON public.alert_threshold_profiles TO service_role;

ALTER TABLE public.alert_threshold_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins manage alert threshold profiles"
  ON public.alert_threshold_profiles FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP TRIGGER IF EXISTS set_alert_threshold_profiles_updated_at ON public.alert_threshold_profiles;
CREATE TRIGGER set_alert_threshold_profiles_updated_at
  BEFORE UPDATE ON public.alert_threshold_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.alert_threshold_profiles (profile, channel, rate_limited_pct, truncated_pct, streaming_failures)
VALUES
  ('admin','webhook', 15, 20, 5),
  ('admin','email', 15, 20, 5),
  ('privilege','webhook', 10, 15, 3),
  ('privilege','email', 10, 15, 3),
  ('none','webhook', 5, 10, 2),
  ('none','email', 5, 10, 2)
ON CONFLICT (profile, channel) DO NOTHING;

-- =========================================================
-- MÓDULO 4: limpeza idempotente dos dados semeados de E2E
-- =========================================================
CREATE OR REPLACE FUNCTION public.purge_e2e_seed_data()
RETURNS TABLE(attempts_removed INTEGER, checkpoints_removed INTEGER, status TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _uid uuid := auth.uid();
  _a integer := 0;
  _c integer := 0;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  DELETE FROM public.notification_attempt_log WHERE source = 'e2e';
  GET DIAGNOSTICS _a = ROW_COUNT;

  DELETE FROM public.export_checkpoints WHERE export_key LIKE 'e2e-%';
  GET DIAGNOSTICS _c = ROW_COUNT;

  INSERT INTO public.admin_sensitive_audit (actor_id, action, route, target, details, payload)
  VALUES (
    _uid,
    'purge_e2e_seed_data',
    '/admin/e2e-cleanup',
    'notification_attempt_log,export_checkpoints',
    format('removidos %s attempts e %s checkpoints', _a, _c),
    jsonb_build_object(
      'attempts_removed', _a,
      'checkpoints_removed', _c,
      'status', CASE WHEN _a + _c = 0 THEN 'noop' ELSE 'purged' END
    )
  );

  RETURN QUERY SELECT _a, _c, (CASE WHEN _a + _c = 0 THEN 'noop' ELSE 'purged' END)::text;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_e2e_seed_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purge_e2e_seed_data() TO authenticated, service_role;