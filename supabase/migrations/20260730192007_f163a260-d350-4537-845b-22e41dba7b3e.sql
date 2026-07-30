-- 1) Remove SECURITY DEFINER view; back it with a definer function + security_invoker view
DROP VIEW IF EXISTS public.marketplace_connections_admin;

CREATE OR REPLACE FUNCTION public.marketplace_connections_visible()
RETURNS TABLE (
  id uuid,
  user_id uuid,
  platform marketplace_platform,
  account_label text,
  status marketplace_status,
  last_sync_at timestamptz,
  error_message text,
  auto_sync_paused boolean,
  auto_sync_paused_at timestamptz,
  auto_sync_paused_reason text,
  auto_sync_paused_by uuid,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id, c.user_id, c.platform, c.account_label, c.status, c.last_sync_at,
         c.error_message, c.auto_sync_paused, c.auto_sync_paused_at,
         c.auto_sync_paused_reason, c.auto_sync_paused_by, c.created_at, c.updated_at
  FROM public.marketplace_connections c
  WHERE auth.uid() IS NOT NULL
    AND (c.user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::app_role));
$$;

REVOKE ALL ON FUNCTION public.marketplace_connections_visible() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.marketplace_connections_visible() TO authenticated, service_role;

CREATE VIEW public.marketplace_connections_admin
WITH (security_invoker = true) AS
  SELECT * FROM public.marketplace_connections_visible();

GRANT SELECT ON public.marketplace_connections_admin TO authenticated, service_role;

-- 2) Guarantee account creator becomes owner in account_members
CREATE OR REPLACE FUNCTION public.ensure_account_owner_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    INSERT INTO public.account_members (account_id, user_id, role)
    VALUES (NEW.id, auth.uid(), 'owner'::account_role)
    ON CONFLICT (account_id, user_id) DO UPDATE SET role = 'owner'::account_role;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_accounts_owner_membership ON public.accounts;
CREATE TRIGGER trg_accounts_owner_membership
AFTER INSERT ON public.accounts
FOR EACH ROW EXECUTE FUNCTION public.ensure_account_owner_membership();

-- 3) campaign_export_jobs: owner OR admin (was owner AND admin)
DROP POLICY IF EXISTS "cej_own_select" ON public.campaign_export_jobs;
DROP POLICY IF EXISTS "cej_own_write" ON public.campaign_export_jobs;

CREATE POLICY "cej_own_select" ON public.campaign_export_jobs
FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "cej_own_write" ON public.campaign_export_jobs
FOR ALL TO authenticated
USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'::app_role))
WITH CHECK (user_id = auth.uid());
