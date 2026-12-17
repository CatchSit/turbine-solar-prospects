-- Run the supplier-mail-invoices Edge Function every 10 minutes (2026-12-14):
-- reads bills from info@ and jackie@ for the Invoices page (102).
--
-- RUN THIS ONLY AFTER 102 is applied and supplier-mail-invoices is
-- deployed. It reuses mail-sync's secret (vault 'mail_sync_secret', set up
-- for 053), so nothing new needs storing.
--
-- To pause it:      select cron.unschedule('supplier-mail-invoices');
-- To check it runs: select * from cron.job_run_details where jobid =
--                     (select jobid from cron.job where jobname = 'supplier-mail-invoices')
--                   order by start_time desc limit 10;

select cron.unschedule('supplier-mail-invoices')
where exists (select 1 from cron.job where jobname = 'supplier-mail-invoices');

select cron.schedule(
  'supplier-mail-invoices',
  '*/10 * * * *',
  $$
  select net.http_post(
    url     := 'https://gkvropheqktytghmiwgp.supabase.co/functions/v1/supplier-mail-invoices',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mail_sync_secret')
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 300000
  );
  $$
);
