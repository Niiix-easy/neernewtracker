
-- Agendamento periódico da reconciliação de planos com Stripe (a cada 6h)
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Remove job anterior se existir
DO $$
BEGIN
  PERFORM cron.unschedule('plans-stripe-sync-6h');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT cron.schedule(
  'plans-stripe-sync-6h',
  '0 */6 * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://project--11647e07-0e3c-4691-9fd1-51b68391c870.lovable.app/api/public/hooks/plans-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-monitor-secret', current_setting('app.monitor_secret', true)
    ),
    body := jsonb_build_object('env','sandbox','source','cron')
  ) AS request_id;
  $cron$
);
