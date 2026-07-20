
-- 1) Restringe EXECUTE em SECURITY DEFINER e funções sensíveis (least-privilege)
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_active_subscription(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_cron_health() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_cron_recent_runs(bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_active_subscription(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_cron_health() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_cron_recent_runs(bigint, integer) TO authenticated, service_role;

-- 2) pwa_settings: remove SELECT público; leitura passa a ser via server function usando service_role
DROP POLICY IF EXISTS "pwa read all" ON public.pwa_settings;
REVOKE SELECT ON public.pwa_settings FROM anon;
CREATE POLICY "pwa read admin" ON public.pwa_settings
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- 3) lgpd_requests: UPDATE/DELETE controlados só para admin, com auditoria
CREATE POLICY "Admins update LGPD requests" ON public.lgpd_requests
  FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins delete LGPD requests" ON public.lgpd_requests
  FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.audit_lgpd_requests_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  -- Registra apenas mutações feitas por admins autenticados (service_role pula)
  IF actor IS NOT NULL THEN
    INSERT INTO public.admin_sensitive_audit (actor_user_id, action, target_type, target_id, details)
    VALUES (
      actor,
      TG_OP,
      'lgpd_request',
      COALESCE(NEW.id, OLD.id),
      jsonb_build_object(
        'kind', COALESCE(NEW.kind, OLD.kind),
        'before', to_jsonb(OLD),
        'after', to_jsonb(NEW)
      )
    );
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.audit_lgpd_requests_change() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_audit_lgpd_requests ON public.lgpd_requests;
CREATE TRIGGER trg_audit_lgpd_requests
  AFTER UPDATE OR DELETE ON public.lgpd_requests
  FOR EACH ROW EXECUTE FUNCTION public.audit_lgpd_requests_change();

-- 4) Bucket lgpd-exports: completar políticas (admin read + bloquear writes de authenticated)
DROP POLICY IF EXISTS "Admins read all LGPD exports" ON storage.objects;
CREATE POLICY "Admins read all LGPD exports" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'lgpd-exports' AND public.has_role(auth.uid(), 'admin'));

-- Bloqueia writes diretos de authenticated/anon (service_role bypassa RLS e continua funcionando)
DROP POLICY IF EXISTS "Block LGPD exports writes" ON storage.objects;
CREATE POLICY "Block LGPD exports writes" ON storage.objects
  FOR INSERT TO authenticated, anon
  WITH CHECK (bucket_id <> 'lgpd-exports');

DROP POLICY IF EXISTS "Block LGPD exports updates" ON storage.objects;
CREATE POLICY "Block LGPD exports updates" ON storage.objects
  FOR UPDATE TO authenticated, anon
  USING (bucket_id <> 'lgpd-exports');

DROP POLICY IF EXISTS "Block LGPD exports deletes" ON storage.objects;
CREATE POLICY "Block LGPD exports deletes" ON storage.objects
  FOR DELETE TO authenticated, anon
  USING (bucket_id <> 'lgpd-exports');
