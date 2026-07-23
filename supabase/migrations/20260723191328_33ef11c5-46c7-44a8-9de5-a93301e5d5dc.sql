
-- Restrict marketplace policies to authenticated role only (was public/{anon,authenticated})
DROP POLICY IF EXISTS "own_products_all" ON public.marketplace_products;
CREATE POLICY "own_products_all" ON public.marketplace_products
  FOR ALL TO authenticated
  USING (auth.uid() = user_id OR has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (auth.uid() = user_id OR has_role(auth.uid(), 'admin'::app_role));

DROP POLICY IF EXISTS "own_sync_runs_all" ON public.marketplace_sync_runs;
CREATE POLICY "own_sync_runs_all" ON public.marketplace_sync_runs
  FOR ALL TO authenticated
  USING (auth.uid() = user_id OR has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (auth.uid() = user_id OR has_role(auth.uid(), 'admin'::app_role));

DROP POLICY IF EXISTS "own_orders_all" ON public.marketplace_orders;
CREATE POLICY "own_orders_all" ON public.marketplace_orders
  FOR ALL TO authenticated
  USING (auth.uid() = user_id OR has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (auth.uid() = user_id OR has_role(auth.uid(), 'admin'::app_role));

DROP POLICY IF EXISTS "own_wh_events_read" ON public.marketplace_webhook_events;
CREATE POLICY "own_wh_events_read" ON public.marketplace_webhook_events
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR has_role(auth.uid(), 'admin'::app_role));

DROP POLICY IF EXISTS "admin_wh_events_write" ON public.marketplace_webhook_events;
CREATE POLICY "admin_wh_events_write" ON public.marketplace_webhook_events
  FOR ALL TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (has_role(auth.uid(), 'admin'::app_role));

-- pixel_events: make write restriction explicit (RLS default-denies without policies,
-- but add explicit deny policies for clarity and defense-in-depth so any future
-- accidental grant to authenticated/anon still cannot write).
CREATE POLICY "pixel_events_deny_client_insert" ON public.pixel_events
  FOR INSERT TO authenticated, anon
  WITH CHECK (false);

CREATE POLICY "pixel_events_deny_client_update" ON public.pixel_events
  FOR UPDATE TO authenticated, anon
  USING (false) WITH CHECK (false);

CREATE POLICY "pixel_events_deny_client_delete" ON public.pixel_events
  FOR DELETE TO authenticated, anon
  USING (false);
