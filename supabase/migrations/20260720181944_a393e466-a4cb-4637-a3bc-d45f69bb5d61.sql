CREATE TABLE IF NOT EXISTS public.pwa_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id = true),
  name text NOT NULL DEFAULT 'NerTracker',
  short_name text NOT NULL DEFAULT 'NerTracker',
  description text NOT NULL DEFAULT 'Rastreia UTM, atribuição e ROAS dos seus leads e vendas em tempo real.',
  icon_url text NOT NULL DEFAULT '/icon-512.png',
  theme_color text NOT NULL DEFAULT '#10b981',
  background_color text NOT NULL DEFAULT '#0b1220',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

GRANT SELECT ON public.pwa_settings TO anon, authenticated;
GRANT ALL ON public.pwa_settings TO service_role;

ALTER TABLE public.pwa_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pwa read all" ON public.pwa_settings;
CREATE POLICY "pwa read all" ON public.pwa_settings FOR SELECT USING (true);

DROP POLICY IF EXISTS "pwa write admin" ON public.pwa_settings;
CREATE POLICY "pwa write admin" ON public.pwa_settings
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

INSERT INTO public.pwa_settings (id) VALUES (true) ON CONFLICT DO NOTHING;