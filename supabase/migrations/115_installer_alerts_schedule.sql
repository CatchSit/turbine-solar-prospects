-- 115: run the installer-alerts Edge Function every 5 minutes.
-- RUN THIS ONLY AFTER 114 is applied and installer-alerts is deployed. It
-- reuses mail-sync's secret (vault 'mail_sync_secret'), so nothing new to store.
--
-- To pause it: select cron.unschedule('installer-alerts');

select cron.unschedule('installer-alerts')
where exists (select 1 from cron.job where jobname = 'installer-alerts');

select cron.schedule(
  'installer-alerts',
  '*/5 * * * *',
  $$
  select net.http_post(
    url     := 'https://gkvropheqktytghmiwgp.supabase.co/functions/v1/installer-alerts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mail_sync_secret')
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);

-- Check: one row, active.
select jobname, schedule, active from cron.job where jobname = 'installer-alerts';
