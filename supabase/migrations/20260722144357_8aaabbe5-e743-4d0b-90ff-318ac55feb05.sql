REVOKE ALL ON FUNCTION public.is_account_member(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_account_role(UUID, UUID, public.account_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_account_member(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_account_role(UUID, UUID, public.account_role) TO authenticated, service_role;