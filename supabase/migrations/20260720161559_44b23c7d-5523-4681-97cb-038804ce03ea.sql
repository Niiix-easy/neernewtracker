REVOKE EXECUTE ON FUNCTION public.admin_cron_health() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_cron_recent_runs(bigint, int) FROM PUBLIC, anon;