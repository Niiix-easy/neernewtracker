
REVOKE EXECUTE ON FUNCTION public.admin_cron_health() FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_cron_recent_runs(bigint, integer) FROM authenticated;
