ALTER TABLE public.rollup_sla_alerts
  ADD COLUMN IF NOT EXISTS ack_actor_email text,
  ADD COLUMN IF NOT EXISTS ack_ip text,
  ADD COLUMN IF NOT EXISTS ack_user_agent text,
  ADD COLUMN IF NOT EXISTS ack_timezone text,
  ADD COLUMN IF NOT EXISTS ack_tz_offset_minutes integer,
  ADD COLUMN IF NOT EXISTS ack_source text,
  ADD COLUMN IF NOT EXISTS resolve_actor_email text,
  ADD COLUMN IF NOT EXISTS resolve_ip text,
  ADD COLUMN IF NOT EXISTS resolve_user_agent text,
  ADD COLUMN IF NOT EXISTS resolve_timezone text,
  ADD COLUMN IF NOT EXISTS resolve_tz_offset_minutes integer,
  ADD COLUMN IF NOT EXISTS resolve_source text;

CREATE INDEX IF NOT EXISTS rollup_sla_alerts_created_at_idx
  ON public.rollup_sla_alerts (created_at DESC);
CREATE INDEX IF NOT EXISTS rollup_sla_alerts_handled_idx
  ON public.rollup_sla_alerts (acknowledged, resolved, created_at DESC);
CREATE INDEX IF NOT EXISTS rollup_sla_alerts_profile_idx
  ON public.rollup_sla_alerts (profile_name, created_at DESC);
CREATE INDEX IF NOT EXISTS rollup_sla_alerts_acknowledged_at_idx
  ON public.rollup_sla_alerts (acknowledged_at DESC);
CREATE INDEX IF NOT EXISTS rollup_sla_alerts_resolved_at_idx
  ON public.rollup_sla_alerts (resolved_at DESC);