-- MÓDULO: Configurações de SLA por tipo/janela, alertas de SLA e auditoria do "Corrigir agora"

CREATE TABLE IF NOT EXISTS public.rollup_sla_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  rollup_kind text NOT NULL DEFAULT 'daily',
  scope_source text,
  scope_campaign text,
  window_days integer NOT NULL DEFAULT 14,
  target_hour_utc integer NOT NULL DEFAULT 3,
  max_delay_hours numeric NOT NULL DEFAULT 2,
  max_failure_rate_pct numeric NOT NULL DEFAULT 20,
  alerts_enabled boolean NOT NULL DEFAULT true,
  cooldown_minutes integer NOT NULL DEFAULT 60,
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rollup_sla_profiles_window_ck CHECK (window_days BETWEEN 1 AND 90),
  CONSTRAINT rollup_sla_profiles_hour_ck CHECK (target_hour_utc BETWEEN 0 AND 23),
  CONSTRAINT rollup_sla_profiles_delay_ck CHECK (max_delay_hours > 0 AND max_delay_hours <= 48),
  CONSTRAINT rollup_sla_profiles_rate_ck CHECK (max_failure_rate_pct >= 0 AND max_failure_rate_pct <= 100),
  CONSTRAINT rollup_sla_profiles_cooldown_ck CHECK (cooldown_minutes BETWEEN 0 AND 1440),
  CONSTRAINT rollup_sla_profiles_kind_ck CHECK (rollup_kind IN ('daily','incremental','reconciliation','export'))
);

CREATE UNIQUE INDEX IF NOT EXISTS rollup_sla_profiles_name_uidx ON public.rollup_sla_profiles (lower(name));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rollup_sla_profiles TO authenticated;
GRANT ALL ON public.rollup_sla_profiles TO service_role;
ALTER TABLE public.rollup_sla_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "sla_profiles_admin_all" ON public.rollup_sla_profiles
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER rollup_sla_profiles_updated_at
  BEFORE UPDATE ON public.rollup_sla_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.rollup_sla_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid REFERENCES public.rollup_sla_profiles(id) ON DELETE CASCADE,
  profile_name text NOT NULL,
  rollup_kind text NOT NULL DEFAULT 'daily',
  trigger text NOT NULL,
  condition text NOT NULL,
  severity text NOT NULL DEFAULT 'warning',
  observed_delay_hours numeric,
  observed_failure_rate_pct numeric,
  threshold_delay_hours numeric,
  threshold_failure_rate_pct numeric,
  window_days integer,
  scope_source text,
  scope_campaign text,
  acknowledged boolean NOT NULL DEFAULT false,
  acknowledged_by uuid,
  acknowledged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rollup_sla_alerts_trigger_ck CHECK (trigger IN ('delay','failure_rate','both')),
  CONSTRAINT rollup_sla_alerts_severity_ck CHECK (severity IN ('warning','critical'))
);

CREATE INDEX IF NOT EXISTS rollup_sla_alerts_created_idx ON public.rollup_sla_alerts (created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rollup_sla_alerts TO authenticated;
GRANT ALL ON public.rollup_sla_alerts TO service_role;
ALTER TABLE public.rollup_sla_alerts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "sla_alerts_admin_all" ON public.rollup_sla_alerts
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TABLE IF NOT EXISTS public.recon_fix_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NOT NULL,
  actor_email text,
  correlation_id text NOT NULL,
  window_days integer NOT NULL,
  recompute_days integer,
  divergences_found integer NOT NULL DEFAULT 0,
  divergences_remaining integer,
  rows_upserted integer,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  result text NOT NULL DEFAULT 'success',
  error text,
  duration_ms integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recon_fix_audit_result_ck CHECK (result IN ('success','partial','error'))
);

CREATE INDEX IF NOT EXISTS recon_fix_audit_created_idx ON public.recon_fix_audit (created_at DESC);

GRANT SELECT, INSERT ON public.recon_fix_audit TO authenticated;
GRANT ALL ON public.recon_fix_audit TO service_role;
ALTER TABLE public.recon_fix_audit ENABLE ROW LEVEL SECURITY;

CREATE POLICY "recon_fix_audit_admin_read" ON public.recon_fix_audit
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "recon_fix_audit_admin_insert" ON public.recon_fix_audit
  FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin') AND actor_user_id = auth.uid());
