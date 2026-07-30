ALTER TABLE public.promotional_free_windows
  ADD COLUMN IF NOT EXISTS public_label text;

UPDATE public.promotional_free_windows
  SET public_label = reason
  WHERE public_label IS NULL;

-- Anon deixa de ler o motivo interno e o autor: apenas colunas seguras.
REVOKE SELECT ON public.promotional_free_windows FROM anon;
GRANT SELECT (id, plan_slug, starts_at, ends_at, active, public_label)
  ON public.promotional_free_windows TO anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.promotional_free_windows TO authenticated;
GRANT ALL ON public.promotional_free_windows TO service_role;

DROP POLICY IF EXISTS "public read active windows" ON public.promotional_free_windows;
CREATE POLICY "public read active windows"
  ON public.promotional_free_windows
  FOR SELECT
  TO anon, authenticated
  USING (active AND now() >= starts_at AND now() <= ends_at);