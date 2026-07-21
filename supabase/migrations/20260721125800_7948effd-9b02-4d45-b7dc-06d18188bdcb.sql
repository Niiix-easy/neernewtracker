
ALTER TABLE public.user_notification_preferences
  ADD COLUMN IF NOT EXISTS quiet_days smallint[] DEFAULT '{}'::smallint[];

CREATE TABLE IF NOT EXISTS public.notification_delivery_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  channel text NOT NULL,
  kind text NOT NULL DEFAULT 'sales_drop',
  status text NOT NULL DEFAULT 'pending',
  attempt integer NOT NULL DEFAULT 1,
  max_attempts integer NOT NULL DEFAULT 5,
  last_error text,
  next_retry_at timestamptz,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  evaluation_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_delivery_attempts TO authenticated;
GRANT ALL ON public.notification_delivery_attempts TO service_role;

ALTER TABLE public.notification_delivery_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "own_delivery_attempts_select" ON public.notification_delivery_attempts;
CREATE POLICY "own_delivery_attempts_select" ON public.notification_delivery_attempts
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "own_delivery_attempts_insert" ON public.notification_delivery_attempts;
CREATE POLICY "own_delivery_attempts_insert" ON public.notification_delivery_attempts
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "own_delivery_attempts_update" ON public.notification_delivery_attempts;
CREATE POLICY "own_delivery_attempts_update" ON public.notification_delivery_attempts
  FOR UPDATE TO authenticated USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_delivery_attempts_user_time
  ON public.notification_delivery_attempts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_attempts_retry
  ON public.notification_delivery_attempts (status, next_retry_at)
  WHERE status = 'pending';

DROP TRIGGER IF EXISTS trg_delivery_attempts_updated ON public.notification_delivery_attempts;
CREATE TRIGGER trg_delivery_attempts_updated
  BEFORE UPDATE ON public.notification_delivery_attempts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
