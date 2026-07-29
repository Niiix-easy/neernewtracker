CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

DO $$
BEGIN
  PERFORM cron.unschedule('archive-notification-history');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT cron.schedule(
  'archive-notification-history',
  '30 3 * * *',
  $$
  SELECT net.http_post(
    url := 'https://nertracker.lovable.app/api/public/hooks/archive-notification-history',
    headers := '{"Content-Type": "application/json", "apikey": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVxdGh3d2dzb3JlaWtvdGJ6ZGpuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ0OTQyNjgsImV4cCI6MjEwMDA3MDI2OH0.HUdCRuhutUR9mlDsWDlyR6_Ters2gZfrC2J8m4ozhM4"}'::jsonb,
    body := '{"source":"cron"}'::jsonb
  );
  $$
);