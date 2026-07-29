REVOKE EXECUTE ON FUNCTION public.can_batch_export(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.can_signed_export(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_batch_export(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_signed_export(uuid) TO authenticated, service_role;