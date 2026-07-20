
CREATE TABLE public.lgpd_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('export','delete')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','ready','failed','completed')),
  storage_path TEXT,
  download_expires_at TIMESTAMPTZ,
  error TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON public.lgpd_requests TO authenticated;
GRANT ALL ON public.lgpd_requests TO service_role;

ALTER TABLE public.lgpd_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users view own LGPD requests"
  ON public.lgpd_requests FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Users create own LGPD requests"
  ON public.lgpd_requests FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Admins view all LGPD requests"
  ON public.lgpd_requests FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER trg_lgpd_updated_at
  BEFORE UPDATE ON public.lgpd_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX idx_lgpd_user ON public.lgpd_requests(user_id, created_at DESC);
CREATE INDEX idx_lgpd_status ON public.lgpd_requests(status) WHERE status IN ('pending','processing');

-- Storage policy: user reads own folder in the private bucket
CREATE POLICY "Owners read own LGPD export"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'lgpd-exports'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Retention (pg_cron)
CREATE EXTENSION IF NOT EXISTS pg_cron;

SELECT cron.schedule('retention-admin-sensitive-audit', '15 3 * * *',
  $$ DELETE FROM public.admin_sensitive_audit WHERE created_at < now() - INTERVAL '30 days'; $$);
SELECT cron.schedule('retention-api-status-history', '20 3 * * *',
  $$ DELETE FROM public.api_status_history WHERE created_at < now() - INTERVAL '30 days'; $$);
SELECT cron.schedule('retention-webhook-events', '25 3 * * *',
  $$ DELETE FROM public.webhook_events WHERE created_at < now() - INTERVAL '30 days'; $$);
SELECT cron.schedule('retention-webhook-idempotency', '30 3 * * *',
  $$ DELETE FROM public.webhook_idempotency WHERE created_at < now() - INTERVAL '7 days'; $$);
SELECT cron.schedule('retention-webhook-rate-limits', '35 3 * * *',
  $$ DELETE FROM public.webhook_rate_limits WHERE created_at < now() - INTERVAL '1 day'; $$);
SELECT cron.schedule('retention-authz-events', '40 3 * * *',
  $$ DELETE FROM public.authz_events WHERE created_at < now() - INTERVAL '90 days'; $$);
SELECT cron.schedule('lgpd-expire-links', '*/30 * * * *',
  $$ UPDATE public.lgpd_requests SET status = 'completed', updated_at = now()
     WHERE status = 'ready' AND download_expires_at < now(); $$);
