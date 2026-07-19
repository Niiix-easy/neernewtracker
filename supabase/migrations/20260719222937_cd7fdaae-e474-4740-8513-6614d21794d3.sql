
-- Roles infrastructure
DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('admin', 'user');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);

GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users read own roles" ON public.user_roles;
CREATE POLICY "users read own roles" ON public.user_roles
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  )
$$;

-- Webhook idempotency (24h TTL)
CREATE TABLE IF NOT EXISTS public.webhook_idempotency (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  idempotency_key text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  UNIQUE (provider, idempotency_key)
);

CREATE INDEX IF NOT EXISTS webhook_idempotency_expires_idx
  ON public.webhook_idempotency (expires_at);
CREATE INDEX IF NOT EXISTS webhook_idempotency_provider_idx
  ON public.webhook_idempotency (provider, processed_at DESC);

GRANT SELECT ON public.webhook_idempotency TO authenticated;
GRANT ALL ON public.webhook_idempotency TO service_role;
ALTER TABLE public.webhook_idempotency ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins view idempotency" ON public.webhook_idempotency;
CREATE POLICY "admins view idempotency" ON public.webhook_idempotency
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- Webhook rate-limit sliding window (60s window)
CREATE TABLE IF NOT EXISTS public.webhook_rate_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  ip text NOT NULL,
  hit_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS webhook_rate_limits_lookup_idx
  ON public.webhook_rate_limits (provider, ip, hit_at DESC);
CREATE INDEX IF NOT EXISTS webhook_rate_limits_hitat_idx
  ON public.webhook_rate_limits (hit_at);

GRANT SELECT ON public.webhook_rate_limits TO authenticated;
GRANT ALL ON public.webhook_rate_limits TO service_role;
ALTER TABLE public.webhook_rate_limits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins view rate limits" ON public.webhook_rate_limits;
CREATE POLICY "admins view rate limits" ON public.webhook_rate_limits
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
