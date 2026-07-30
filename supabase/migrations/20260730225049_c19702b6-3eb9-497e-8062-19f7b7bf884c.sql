-- 1. Revoke public/anon EXECUTE on trigger-only SECURITY DEFINER function
REVOKE ALL ON FUNCTION public.ensure_account_owner_membership() FROM PUBLIC, anon, authenticated;

-- 2. account_members: prevent privilege escalation on INSERT
DROP POLICY IF EXISTS "owner/admin manage members" ON public.account_members;
CREATE POLICY "owner/admin manage members"
ON public.account_members FOR INSERT TO authenticated
WITH CHECK (
  has_account_role(auth.uid(), account_id, 'owner'::account_role)
  OR (
    has_account_role(auth.uid(), account_id, 'admin'::account_role)
    AND role <> 'owner'::account_role
  )
);

-- also prevent escalation through UPDATE
DROP POLICY IF EXISTS "owner/admin update members" ON public.account_members;
CREATE POLICY "owner/admin update members"
ON public.account_members FOR UPDATE TO authenticated
USING (
  has_account_role(auth.uid(), account_id, 'owner'::account_role)
  OR has_account_role(auth.uid(), account_id, 'admin'::account_role)
)
WITH CHECK (
  has_account_role(auth.uid(), account_id, 'owner'::account_role)
  OR (
    has_account_role(auth.uid(), account_id, 'admin'::account_role)
    AND role <> 'owner'::account_role
  )
);

-- 3. marketplace_orders: connection must belong to the same user
DROP POLICY IF EXISTS own_orders_all ON public.marketplace_orders;
CREATE POLICY own_orders_all
ON public.marketplace_orders FOR ALL TO authenticated
USING (auth.uid() = user_id OR has_role(auth.uid(), 'admin'::app_role))
WITH CHECK (
  (
    auth.uid() = user_id
    AND (
      connection_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.marketplace_connections c
        WHERE c.id = marketplace_orders.connection_id
          AND c.user_id = marketplace_orders.user_id
      )
    )
  )
  OR has_role(auth.uid(), 'admin'::app_role)
);

-- 4. visitors: explicit fail-closed admin-only write policies, no anon access
REVOKE ALL ON TABLE public.visitors FROM anon;
ALTER TABLE public.visitors ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS visitors_admin_insert ON public.visitors;
CREATE POLICY visitors_admin_insert ON public.visitors FOR INSERT TO authenticated
WITH CHECK (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS visitors_admin_update ON public.visitors;
CREATE POLICY visitors_admin_update ON public.visitors FOR UPDATE TO authenticated
USING (has_role(auth.uid(), 'admin'::app_role))
WITH CHECK (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS visitors_admin_delete ON public.visitors;
CREATE POLICY visitors_admin_delete ON public.visitors FOR DELETE TO authenticated
USING (has_role(auth.uid(), 'admin'::app_role));
GRANT ALL ON TABLE public.visitors TO service_role;