DROP POLICY IF EXISTS "app_settings readable by authenticated" ON public.app_settings;
CREATE POLICY "app_settings readable by admins"
ON public.app_settings FOR SELECT
TO authenticated
USING (public.has_role(auth.uid(), 'admin'::app_role));