
-- =====================================================
-- Fase 1: Fundação de sync multi-marketplace
-- =====================================================

-- Pedidos normalizados
CREATE TABLE public.marketplace_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  connection_id UUID NOT NULL REFERENCES public.marketplace_connections(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  external_id TEXT NOT NULL,
  channel_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  customer_name TEXT,
  customer_email TEXT,
  currency TEXT DEFAULT 'BRL',
  gross_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  fees_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  shipping_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_amount NUMERIC(12,2) GENERATED ALWAYS AS (gross_amount - fees_amount - shipping_amount) STORED,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_payload JSONB,
  ordered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (connection_id, external_id)
);
CREATE INDEX idx_mp_orders_user_platform_date ON public.marketplace_orders(user_id, platform, ordered_at DESC);
CREATE INDEX idx_mp_orders_connection ON public.marketplace_orders(connection_id, ordered_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_orders TO authenticated;
GRANT ALL ON public.marketplace_orders TO service_role;
ALTER TABLE public.marketplace_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own_orders_all" ON public.marketplace_orders FOR ALL
  USING (auth.uid() = user_id OR public.has_role(auth.uid(),'admin'))
  WITH CHECK (auth.uid() = user_id OR public.has_role(auth.uid(),'admin'));

-- Produtos normalizados
CREATE TABLE public.marketplace_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  connection_id UUID NOT NULL REFERENCES public.marketplace_connections(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  external_id TEXT NOT NULL,
  sku TEXT,
  title TEXT NOT NULL,
  price NUMERIC(12,2) NOT NULL DEFAULT 0,
  stock INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  image_url TEXT,
  raw_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (connection_id, external_id)
);
CREATE INDEX idx_mp_products_user ON public.marketplace_products(user_id, platform);
CREATE INDEX idx_mp_products_low_stock ON public.marketplace_products(user_id, stock) WHERE stock <= 5;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_products TO authenticated;
GRANT ALL ON public.marketplace_products TO service_role;
ALTER TABLE public.marketplace_products ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own_products_all" ON public.marketplace_products FOR ALL
  USING (auth.uid() = user_id OR public.has_role(auth.uid(),'admin'))
  WITH CHECK (auth.uid() = user_id OR public.has_role(auth.uid(),'admin'));

-- Histórico de execuções de sync
CREATE TABLE public.marketplace_sync_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  connection_id UUID NOT NULL REFERENCES public.marketplace_connections(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'incremental',
  status TEXT NOT NULL DEFAULT 'running',
  orders_new INT NOT NULL DEFAULT 0,
  orders_updated INT NOT NULL DEFAULT 0,
  products_new INT NOT NULL DEFAULT 0,
  products_updated INT NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  duration_ms INT
);
CREATE INDEX idx_mp_sync_runs_conn ON public.marketplace_sync_runs(connection_id, started_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_sync_runs TO authenticated;
GRANT ALL ON public.marketplace_sync_runs TO service_role;
ALTER TABLE public.marketplace_sync_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own_sync_runs_all" ON public.marketplace_sync_runs FOR ALL
  USING (auth.uid() = user_id OR public.has_role(auth.uid(),'admin'))
  WITH CHECK (auth.uid() = user_id OR public.has_role(auth.uid(),'admin'));

-- Log de webhooks por marketplace
CREATE TABLE public.marketplace_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,
  connection_id UUID REFERENCES public.marketplace_connections(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  topic TEXT,
  external_id TEXT,
  status TEXT NOT NULL DEFAULT 'received',
  signature_valid BOOLEAN,
  payload JSONB NOT NULL,
  headers JSONB,
  error_message TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ
);
CREATE INDEX idx_mp_wh_events_platform_date ON public.marketplace_webhook_events(platform, received_at DESC);
CREATE INDEX idx_mp_wh_events_conn ON public.marketplace_webhook_events(connection_id, received_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_webhook_events TO authenticated;
GRANT ALL ON public.marketplace_webhook_events TO service_role;
ALTER TABLE public.marketplace_webhook_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own_wh_events_read" ON public.marketplace_webhook_events FOR SELECT
  USING (auth.uid() = user_id OR public.has_role(auth.uid(),'admin'));
CREATE POLICY "admin_wh_events_write" ON public.marketplace_webhook_events FOR ALL
  USING (public.has_role(auth.uid(),'admin'))
  WITH CHECK (public.has_role(auth.uid(),'admin'));

-- Mapeamento de canais/lojas
CREATE TABLE public.marketplace_channel_mappings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  connection_id UUID NOT NULL REFERENCES public.marketplace_connections(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  channel_name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (connection_id, channel_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_channel_mappings TO authenticated;
GRANT ALL ON public.marketplace_channel_mappings TO service_role;
ALTER TABLE public.marketplace_channel_mappings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own_mappings_all" ON public.marketplace_channel_mappings FOR ALL
  USING (auth.uid() = user_id OR public.has_role(auth.uid(),'admin'))
  WITH CHECK (auth.uid() = user_id OR public.has_role(auth.uid(),'admin'));

-- Triggers de updated_at
CREATE TRIGGER trg_mp_orders_upd BEFORE UPDATE ON public.marketplace_orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_mp_products_upd BEFORE UPDATE ON public.marketplace_products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
