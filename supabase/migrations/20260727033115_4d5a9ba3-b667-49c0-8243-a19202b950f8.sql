CREATE TABLE public.app_notification_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL,
  sender text NOT NULL DEFAULT 'NeerTracker',
  subject text NOT NULL,
  body text NOT NULL,
  correlation_id text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  delivered_at timestamptz,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_notification_queue_status_chk CHECK (status IN ('pending','delivered','failed'))
);

CREATE UNIQUE INDEX app_notification_queue_dedupe
  ON public.app_notification_queue (user_id, kind, correlation_id);
CREATE INDEX app_notification_queue_pending
  ON public.app_notification_queue (user_id, status, next_attempt_at);

GRANT SELECT, UPDATE ON public.app_notification_queue TO authenticated;
GRANT ALL ON public.app_notification_queue TO service_role;

ALTER TABLE public.app_notification_queue ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own notifications read"
  ON public.app_notification_queue FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "own notifications update"
  ON public.app_notification_queue FOR UPDATE TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "notifications service role"
  ON public.app_notification_queue FOR ALL TO service_role
  USING (true) WITH CHECK (true);

CREATE TRIGGER app_notification_queue_set_updated_at
  BEFORE UPDATE ON public.app_notification_queue
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();