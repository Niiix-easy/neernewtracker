REVOKE EXECUTE ON FUNCTION public.archive_notification_history(integer, integer) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.archive_notification_history(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.archive_notification_history(integer, integer) TO service_role;