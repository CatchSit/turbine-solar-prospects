-- 114: telling installer firms about their bookings, and the office when a
-- firm finishes (Greg, 2026-12-31). Run 112 first. Safe to run twice.
--
-- installer_notices remembers what each firm was last told about each booking.
-- Every 5 minutes (115) the installer-alerts function compares that with the
-- bookings as they stand. A difference that has not changed for 15 minutes is
-- sent, so a mistake put right in that time is never seen. The same check
-- covers new bookings, moved dates, firms taken off, and leads that are lost
-- or deleted (what a firm can open is still decided by 112).

do $$
begin
  if to_regprocedure('public.installer_open_bookings(uuid)') is null then
    raise exception 'Run 112_installer_app.sql first';
  end if;
end $$;

-- -- 1. What each firm has been told --------------------------------------------
create table if not exists installer_notices (
  prospect_id  uuid not null references prospects(id) on delete cascade,
  trade        text not null,
  installer_id uuid not null references installers(id) on delete cascade,
  told_from    date,          -- the days the firm was last told; empty = not on this job
  told_to      date,
  told_at      timestamptz,   -- empty = booked before this began, so never told
  told_how     text,          -- 'app', 'email' or 'app and email'
  want_from    date,          -- the days waiting to be sent; empty = taken off
  want_to      date,
  want_since   timestamptz,   -- empty = nothing waiting
  tries        int not null default 0,
  failed       text,          -- why the last try didn't go
  claimed_at   timestamptz,   -- being sent now
  finish_told  timestamptz,   -- the finished_at the office was last emailed about
  finish_tries int not null default 0,
  finish_claimed_at timestamptz,
  primary key (prospect_id, trade, installer_id)
);
alter table installer_notices enable row level security;
drop policy if exists "Turbine Energy read" on installer_notices;
create policy "Turbine Energy read" on installer_notices for select to authenticated
  using (lower(coalesce(auth.jwt() ->> 'email', '')) like '%@turbineenergyuk.co.uk');
-- No write rules: only the functions below write here.

-- Bookings made before today are taken as known, so nobody is messaged about them now.
insert into installer_notices (prospect_id, trade, installer_id, told_from, told_to, finish_told)
select b.prospect_id, b.trade, b.installer_id, b.starts_on, b.ends_on, b.finished_at
  from install_bookings b
 where b.starts_on is not null and not exists (select 1 from installer_notices)
on conflict do nothing;

-- -- 2. The phones to notify ----------------------------------------------------
-- Tied to the phone's sign-in: signing out, a new password or switching the
-- login off ends the sign-in, and the notifications with it. No read rules.
create table if not exists installer_devices (
  token        text primary key check (token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,80}\]$'),
  installer_id uuid not null references installers(id) on delete cascade,
  session_id   uuid not null,
  seen_at      timestamptz not null default now()
);
create index if not exists installer_devices_installer_idx on installer_devices (installer_id);
alter table installer_devices enable row level security;

create or replace function installer_save_device(p_token text)
returns void language plpgsql security definer set search_path = public as $$
declare v uuid := require_installer();
begin
  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,80}\]$' then raise exception 'Not a phone we can notify'; end if;
  insert into installer_devices (token, installer_id, session_id)
  values (p_token, v, (auth.jwt() ->> 'session_id')::uuid)
  on conflict (token) do update set installer_id = excluded.installer_id, session_id = excluded.session_id, seen_at = now();
  delete from installer_devices d where d.installer_id = v and d.token not in
    (select token from installer_devices where installer_id = v order by seen_at desc limit 20);
end $$;
revoke all on function installer_save_device(text) from public, anon;
grant execute on function installer_save_device(text) to authenticated;

-- -- 3. What needs sending ------------------------------------------------------
-- Notes what has changed since last time, then hands over whatever has stood
-- still for 15 minutes. A row handed over is not handed over again for 10
-- minutes, and is given up on after 3 goes.
create or replace function installer_alerts_take()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Europe/London')::date;
  v_bookings jsonb; v_finished jsonb;
begin
  if not pg_try_advisory_xact_lock(hashtext('installer_alerts')) then return '{"bookings": [], "finished": []}'; end if;
  delete from installer_devices d where not exists (select 1 from auth.sessions s where s.id = d.session_id);

  insert into installer_notices (prospect_id, trade, installer_id)
  select b.prospect_id, b.trade, b.installer_id from installers f, lateral installer_open_bookings(f.id) b
  on conflict do nothing;

  with now_is as (
    select n.prospect_id, n.trade, n.installer_id, b.starts_on as d_from, b.ends_on as d_to, n.want_since,
           -- Nothing to say: it is what they were told, or the days have already gone.
           (b.starts_on, b.ends_on) is not distinct from (n.told_from, n.told_to)
             or greatest(b.ends_on, n.told_to) < today as quiet,
           (b.starts_on, b.ends_on) is not distinct from (n.told_from, n.told_to) as known,
           n.want_since is not null and (b.starts_on, b.ends_on) is not distinct from (n.want_from, n.want_to) as same
      from installer_notices n
      left join lateral (select x.starts_on, x.ends_on from installer_open_bookings(n.installer_id) x
                          where x.prospect_id = n.prospect_id and x.trade = n.trade) b on true
  )
  update installer_notices n set
      told_from  = case when w.quiet then w.d_from else n.told_from end,
      told_to    = case when w.quiet then w.d_to else n.told_to end,
      want_from  = case when not w.quiet then w.d_from end,
      want_to    = case when not w.quiet then w.d_to end,
      want_since = case when not w.quiet then now() end,
      tries = 0, failed = null
    from now_is w
   where (n.prospect_id, n.trade, n.installer_id) = (w.prospect_id, w.trade, w.installer_id)
     and case when w.quiet then not w.known or w.want_since is not null else not w.same end;

  with waiting as (
    -- One job's changes for one firm go together, once the last has settled.
    select n.*, max(n.want_since) over (partition by n.prospect_id, n.installer_id) as settled
      from installer_notices n where n.want_since is not null and n.tries < 3
  ), taken as (
    update installer_notices n set claimed_at = now(), tries = n.tries + 1
      from waiting w
     where (n.prospect_id, n.trade, n.installer_id) = (w.prospect_id, w.trade, w.installer_id)
       and w.settled <= now() - interval '15 minutes'
       and (n.claimed_at is null or n.claimed_at < now() - interval '10 minutes')
    returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'job', t.prospect_id, 'trade', t.trade, 'firm', t.installer_id, 'from', t.want_from, 'to', t.want_to,
      'was_from', t.told_from, 'was_to', t.told_to,
      'kind', case when t.told_from is null then 'new' when t.want_from is null then 'off' else 'moved' end,
      'firm_name', f.name, 'email', f.email,
      'still', exists (select 1 from installer_open_bookings(t.installer_id) o where o.prospect_id = t.prospect_id),
      'customer', p.customer_name, 'address', p.address, 'postcode', p.postcode,
      'tokens', (select coalesce(jsonb_agg(d.token), '[]') from installer_devices d
                  join installer_logins l on l.installer_id = d.installer_id and l.is_on
                  join auth.users u on u.id = l.auth_user_id and lower(u.email) = l.email
                  join auth.sessions s on s.id = d.session_id and s.user_id = l.auth_user_id
                 where d.installer_id = t.installer_id and f.active)
    ) order by t.want_from, t.trade), '[]') into v_bookings
    from taken t join installers f on f.id = t.installer_id join prospects p on p.id = t.prospect_id;

  with due as (
    select n.prospect_id, n.trade, n.installer_id, b.finished_at
      from installer_notices n
      join install_bookings b on (b.prospect_id, b.trade, b.installer_id) = (n.prospect_id, n.trade, n.installer_id)
      join prospects p on p.id = b.prospect_id and p.deleted_at is null
     where b.finished_at <= now() - interval '15 minutes' and b.finished_at is distinct from n.finish_told
       and n.finish_tries < 3 and (n.finish_claimed_at is null or n.finish_claimed_at < now() - interval '10 minutes')
  ), taken as (
    update installer_notices n set finish_claimed_at = now(), finish_tries = n.finish_tries + 1
      from due d where (n.prospect_id, n.trade, n.installer_id) = (d.prospect_id, d.trade, d.installer_id)
    returning n.*, d.finished_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'job', t.prospect_id, 'trade', t.trade, 'firm', t.installer_id, 'at', t.finished_at, 'firm_name', f.name,
      'customer', p.customer_name, 'address', p.address, 'postcode', p.postcode, 'rep', p.assigned_to_email,
      'photos', (select count(*) from lead_documents d where d.prospect_id = t.prospect_id and d.installer_id = t.installer_id and d.deleted_at is null),
      'left', (select coalesce(jsonb_agg(jsonb_build_object('trade', b.trade, 'firm_name', g.name) order by b.trade), '[]')
                 from install_bookings b join installers g on g.id = b.installer_id
                where b.prospect_id = t.prospect_id and b.finished_at is null))
    order by t.finished_at), '[]') into v_finished
    from taken t join installers f on f.id = t.installer_id join prospects p on p.id = t.prospect_id;

  return jsonb_build_object('bookings', v_bookings, 'finished', v_finished);
end $$;

-- How one went. p_how empty = it didn't go. p_stop = don't try again.
create or replace function installer_alert_sent(p_job uuid, p_trade text, p_firm uuid, p_from date, p_to date,
                                                p_how text, p_problem text default null, p_stop boolean default false)
returns void language sql security definer set search_path = public as $$
  update installer_notices set claimed_at = null,
      told_from = case when p_how is null then told_from else p_from end,
      told_to = case when p_how is null then told_to else p_to end,
      told_at = case when p_how is null then told_at else now() end,
      told_how = coalesce(p_how, told_how),
      failed = case when p_how is null then left(p_problem, 200) end,
      tries = case when p_how is not null then 0 when p_stop then 3 else tries end,
      -- Changed again while this was going out: the next run sees the difference.
      want_since = case when p_how is null then want_since end
   where prospect_id = p_job and trade = p_trade and installer_id = p_firm
$$;
create or replace function installer_finish_sent(p_job uuid, p_trade text, p_firm uuid, p_at timestamptz, p_ok boolean)
returns void language sql security definer set search_path = public as $$
  update installer_notices set finish_claimed_at = null,
      finish_told = case when p_ok then p_at else finish_told end,
      finish_tries = case when p_ok then 0 else finish_tries end
   where prospect_id = p_job and trade = p_trade and installer_id = p_firm
$$;
create or replace function installer_device_gone(p_token text)
returns void language sql security definer set search_path = public as $$
  delete from installer_devices where token = p_token
$$;

revoke all on function installer_alerts_take(), installer_alert_sent(uuid, text, uuid, date, date, text, text, boolean),
  installer_finish_sent(uuid, text, uuid, timestamptz, boolean), installer_device_gone(text) from public, anon, authenticated;
grant execute on function installer_alerts_take(), installer_alert_sent(uuid, text, uuid, date, date, text, text, boolean),
  installer_finish_sent(uuid, text, uuid, timestamptz, boolean), installer_device_gone(text) to service_role;

-- Check: two rows, rules on for both.
select relname, relrowsecurity from pg_class where relname in ('installer_notices', 'installer_devices') order by 1;
