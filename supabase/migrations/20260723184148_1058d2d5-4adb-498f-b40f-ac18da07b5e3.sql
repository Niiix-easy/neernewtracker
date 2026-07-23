-- =========================================================================
-- Security remediations — 11 findings do último scan (2026-07-23)
-- =========================================================================

-- 1) SECURITY DEFINER admin-only: revogar EXECUTE de PUBLIC/anon/authenticated
--    e deixar apenas service_role. As chamadas legítimas partem de server
--    functions autenticadas que já validam has_role() antes de invocar.
DO $$
DECLARE
  fn text;
  admin_only text[] := ARRAY[
    'admin_cron_health()',
    'admin_cron_recent_runs(bigint,integer)',
    'audit_lgpd_requests_change()',
    'export_health_stats(integer)',
    'claim_export_audit(text,text,text,jsonb,text,integer)'
  ];
BEGIN
  FOREACH fn IN ARRAY admin_only LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', fn);
  END LOOP;
END $$;

-- has_role / has_account_role / is_account_member / has_active_subscription
-- continuam executáveis por authenticated (usadas em policies RLS via auth.uid()),
-- mas revogamos anon e PUBLIC para reduzir superfície.
REVOKE ALL ON FUNCTION public.has_role(uuid, app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, app_role) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.has_account_role(uuid, uuid, account_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_account_role(uuid, uuid, account_role) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_account_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_account_member(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.has_active_subscription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_subscription(uuid) TO authenticated, service_role;

-- check_export_rate_limit é chamado pelo próprio usuário autenticado durante export;
-- não deve ser acessível a anon.
REVOKE ALL ON FUNCTION public.check_export_rate_limit(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_export_rate_limit(text, integer, integer) TO authenticated, service_role;

-- 2) marketplace_channel_mappings: policy own_mappings_all estava TO public;
--    restringir a authenticated (mantém a mesma expressão).
DROP POLICY IF EXISTS own_mappings_all ON public.marketplace_channel_mappings;
CREATE POLICY own_mappings_all
  ON public.marketplace_channel_mappings
  FOR ALL
  TO authenticated
  USING ((auth.uid() = user_id) OR public.has_role(auth.uid(), 'admin'))
  WITH CHECK ((auth.uid() = user_id) OR public.has_role(auth.uid(), 'admin'));

-- 3) webhook_settings: falta write policy admin. Adiciona INSERT/UPDATE/DELETE
--    scoped a admin. SELECT permanece via policy existente.
CREATE POLICY "admins write settings"
  ON public.webhook_settings
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- 4) tax_identities: impedir DELETE quando existir account vinculada.
CREATE OR REPLACE FUNCTION public.prevent_tax_identity_delete_when_linked()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.accounts WHERE tax_identity_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete tax_identity % — still referenced by accounts', OLD.id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_tax_identity_delete ON public.tax_identities;
CREATE TRIGGER trg_prevent_tax_identity_delete
  BEFORE DELETE ON public.tax_identities
  FOR EACH ROW EXECUTE FUNCTION public.prevent_tax_identity_delete_when_linked();

REVOKE ALL ON FUNCTION public.prevent_tax_identity_delete_when_linked() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_tax_identity_delete_when_linked() TO service_role;