REVOKE ALL ON public.app_notification_queue FROM anon;
GRANT SELECT, UPDATE ON public.app_notification_queue TO authenticated;
GRANT ALL ON public.app_notification_queue TO service_role;