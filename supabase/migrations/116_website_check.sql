-- 116: check the website every 10 minutes and email Greg and info@ if it stops
-- working (Greg, 2027-01-01). Run AFTER the website-check function is deployed.
-- Safe to run twice. Reuses mail-sync's secret, so nothing new to store.
--
-- To pause it: select cron.unschedule('website-check');

-- One row: how the last check went, and whether anyone has been told.
create table if not exists website_check (
  id            int primary key default 1 check (id = 1),
  checked_at    timestamptz,
  problems      jsonb not null default '[]',
  first_ok_at   timestamptz,   -- empty until the "now on" email has gone
  failing_since timestamptz,
  fails         int not null default 0,
  told_at       timestamptz,
  mail_problem  text
);
-- No rules on purpose: only the function (service role) reads or writes it.
alter table website_check enable row level security;
insert into website_check (id) values (1) on conflict do nothing;

select cron.unschedule('website-check')
where exists (select 1 from cron.job where jobname = 'website-check');

select cron.schedule(
  'website-check',
  '*/10 * * * *',
  $$
  select net.http_post(
    url     := 'https://gkvropheqktytghmiwgp.supabase.co/functions/v1/website-check',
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
select jobname, schedule, active from cron.job where jobname = 'website-check';
