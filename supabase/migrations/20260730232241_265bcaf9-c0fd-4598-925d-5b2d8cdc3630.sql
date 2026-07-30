CREATE TABLE public.security_scan_runs (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  correlation_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'completed',
  started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  finished_at TIMESTAMP WITH TIME ZONE,
  total_findings INTEGER NOT NULL DEFAULT 0,
  remaining_findings INTEGER NOT NULL DEFAULT 0,
  accepted_findings INTEGER NOT NULL DEFAULT 0,
  snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  triggered_by UUID,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_security_scan_runs_started ON public.security_scan_runs (started_at DESC);
CREATE UNIQUE INDEX idx_security_scan_runs_correlation ON public.security_scan_runs (correlation_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.security_scan_runs TO authenticated;
GRANT ALL ON public.security_scan_runs TO service_role;

ALTER TABLE public.security_scan_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "security_scan_runs_admin_read" ON public.security_scan_runs
FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "security_scan_runs_admin_write" ON public.security_scan_runs
FOR INSERT TO authenticated
WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "security_scan_runs_admin_update" ON public.security_scan_runs
FOR UPDATE TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role))
WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "security_scan_runs_admin_delete" ON public.security_scan_runs
FOR DELETE TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role));

CREATE TABLE public.security_scan_schedule (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT false,
  frequency TEXT NOT NULL DEFAULT 'daily',
  window_start_hour INTEGER NOT NULL DEFAULT 3,
  window_end_hour INTEGER NOT NULL DEFAULT 5,
  timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
  notify_slack BOOLEAN NOT NULL DEFAULT true,
  notify_webhook BOOLEAN NOT NULL DEFAULT false,
  notify_internal BOOLEAN NOT NULL DEFAULT true,
  webhook_url TEXT,
  last_run_at TIMESTAMP WITH TIME ZONE,
  next_run_at TIMESTAMP WITH TIME ZONE,
  updated_by UUID,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  CONSTRAINT security_scan_schedule_frequency_chk CHECK (frequency IN ('hourly','every_6h','daily','weekly')),
  CONSTRAINT security_scan_schedule_window_chk CHECK (window_start_hour BETWEEN 0 AND 23 AND window_end_hour BETWEEN 0 AND 23)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.security_scan_schedule TO authenticated;
GRANT ALL ON public.security_scan_schedule TO service_role;

ALTER TABLE public.security_scan_schedule ENABLE ROW LEVEL SECURITY;

CREATE POLICY "security_scan_schedule_admin_all" ON public.security_scan_schedule
FOR ALL TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role))
WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

CREATE TRIGGER trg_security_scan_schedule_updated_at
BEFORE UPDATE ON public.security_scan_schedule
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.security_scan_schedule (enabled, frequency, window_start_hour, window_end_hour)
VALUES (false, 'daily', 3, 5);