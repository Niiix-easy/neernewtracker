
CREATE TABLE public.monitor_settings (
  id integer PRIMARY KEY DEFAULT 1,
  duplicate_window integer NOT NULL DEFAULT 200 CHECK (duplicate_window BETWEEN 10 AND 5000),
  duplicate_threshold numeric(4,3) NOT NULL DEFAULT 0.25 CHECK (duplicate_threshold >= 0 AND duplicate_threshold <= 1),
  monitor_shared_secret text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT monitor_settings_singleton CHECK (id = 1)
);

GRANT SELECT, UPDATE ON public.monitor_settings TO authenticated;
GRANT ALL ON public.monitor_settings TO service_role;

ALTER TABLE public.monitor_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins read monitor_settings"
  ON public.monitor_settings FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "admins update monitor_settings"
  ON public.monitor_settings FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

INSERT INTO public.monitor_settings (id) VALUES (1) ON CONFLICT DO NOTHING;
