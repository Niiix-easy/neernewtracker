
CREATE TYPE public.marketplace_platform AS ENUM (
  'shopify','woocommerce','nuvemshop','hotmart','kiwify','eduzz','mercadolivre','shopee'
);

CREATE TYPE public.marketplace_status AS ENUM ('pending','connected','error','disabled');

CREATE TABLE public.marketplace_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform public.marketplace_platform NOT NULL,
  account_label TEXT NOT NULL,
  credentials JSONB NOT NULL DEFAULT '{}'::jsonb,
  status public.marketplace_status NOT NULL DEFAULT 'pending',
  last_sync_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, platform, account_label)
);

CREATE INDEX idx_marketplace_connections_user ON public.marketplace_connections(user_id, platform);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_connections TO authenticated;
GRANT ALL ON public.marketplace_connections TO service_role;

ALTER TABLE public.marketplace_connections ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own connections select"
ON public.marketplace_connections FOR SELECT TO authenticated
USING (auth.uid() = user_id OR public.has_role(auth.uid(),'admin'));

CREATE POLICY "own connections insert"
ON public.marketplace_connections FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id);

CREATE POLICY "own connections update"
ON public.marketplace_connections FOR UPDATE TO authenticated
USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "own connections delete"
ON public.marketplace_connections FOR DELETE TO authenticated
USING (auth.uid() = user_id);

CREATE TRIGGER set_marketplace_connections_updated_at
BEFORE UPDATE ON public.marketplace_connections
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
