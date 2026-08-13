-- Reaponta os jobs pg_cron dos endpoints internos (/api/public/hooks/*) para o
-- segredo server-only `CRON_SHARED_SECRET`, enviado no header `x-cron-secret`.
--
-- Motivo: os hooks eram autenticados com a chave anon/publishable, que é
-- pública (vai no bundle do navegador). Agora os handlers exigem
-- CRON_SHARED_SECRET (ou MONITOR_SHARED_SECRET) e falham fechado.
--
-- Uso: substitua <CRON_SHARED_SECRET> pelo valor configurado nos secrets e
-- execute uma vez no banco. Idempotente.
DO $$
DECLARE j RECORD; new_cmd text;
BEGIN
  FOR j IN SELECT jobid, jobname, command FROM cron.job WHERE command LIKE '%/api/public/hooks/%' LOOP
    new_cmd := j.command;
    new_cmd := regexp_replace(new_cmd, '''apikey''\s*,\s*''[^'']*''', '''x-cron-secret'', ''<CRON_SHARED_SECRET>''', 'gi');
    new_cmd := regexp_replace(new_cmd, '"apikey"\s*:\s*"[^"]*"', '"x-cron-secret": "<CRON_SHARED_SECRET>"', 'gi');
    IF new_cmd <> j.command THEN
      PERFORM cron.alter_job(job_id := j.jobid, command := new_cmd);
    END IF;
  END LOOP;
END $$;
