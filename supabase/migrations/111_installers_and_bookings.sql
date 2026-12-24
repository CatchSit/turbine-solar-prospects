-- 111: installer firms, and booking them on a job (new look stage 4A, Greg,
-- 2026-12-24). Run 093 first. Safe to run twice.
--
-- installers        the firms. Managers add and change them; never deleted,
--                   only made inactive.
-- install_bookings  which firm does which trade on a job, and when. One firm
--                   per trade per job. No dates yet = "not confirmed".
-- install_checklists (044) stays what the calendar and Home read. While a
--                   trade is booked its name, Done and N/A always follow the
--                   booking, even if an old page saves something else.
-- install_plan_save saves the whole Install tab in one go: all of it or none.
--
-- Installers themselves can read nothing here yet: that comes with the app.

do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'install_checklists' and column_name = 'installer_name') then
    raise exception 'Run 093_install_checklist_installer.sql first';
  end if;
end $$;

-- -- 1. The firms -------------------------------------------------------------
create table if not exists installers (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(name) between 1 and 120),
  contact_name  text check (char_length(contact_name) <= 120),
  phone         text check (char_length(phone) <= 40),
  email         text check (char_length(email) <= 200),
  trades        text[] not null check (cardinality(trades) > 0
                  and trades <@ array['scaffold', 'electrician', 'roofer', 'plumber', 'installer']),
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    text
);
create unique index if not exists installers_name_key on installers (lower(name));
alter table installers enable row level security;

drop policy if exists "Turbine Energy read" on installers;
create policy "Turbine Energy read" on installers for select to authenticated
  using (lower(coalesce(auth.jwt() ->> 'email', '')) like '%@turbineenergyuk.co.uk');
drop policy if exists "Manager insert" on installers;
create policy "Manager insert" on installers for insert to authenticated with check (is_manager());
drop policy if exists "Manager update" on installers;
create policy "Manager update" on installers for update to authenticated using (is_manager()) with check (is_manager());
-- No delete policy: untick Active.

create or replace function installers_tidy()
returns trigger language plpgsql set search_path = public as $$
begin
  new.name := regexp_replace(btrim(coalesce(new.name, '')), '\s+', ' ', 'g');
  new.contact_name := nullif(btrim(new.contact_name), '');
  new.phone := nullif(btrim(new.phone), '');
  new.email := lower(nullif(btrim(new.email), ''));
  if new.name = '' then raise exception 'Give the firm a name'; end if;
  if new.email is not null and new.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'That email address doesn''t look right';
  end if;
  -- A Turbine address opens the whole CRM, so an installer must never have one.
  if new.email ~ '@([^@]*\.)?turbineenergyuk\.' then
    raise exception 'Use the firm''s own email, not a Turbine one';
  end if;
  new.updated_at := now();
  new.updated_by := lower(auth.jwt() ->> 'email');
  if tg_op = 'UPDATE' then new.created_at := old.created_at; else new.created_at := now(); end if;
  return new;
end $$;
drop trigger if exists trg_installers_tidy on installers;
create trigger trg_installers_tidy before insert or update on installers
  for each row execute function installers_tidy();

-- -- 2. The bookings ----------------------------------------------------------
create table if not exists install_bookings (
  prospect_id   uuid not null references prospects(id) on delete cascade,
  trade         text not null check (trade in ('scaffold', 'electrician', 'roofer', 'plumber', 'installer')),
  installer_id  uuid not null references installers(id),
  starts_on     date,
  ends_on       date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    text,
  primary key (prospect_id, trade),
  constraint install_bookings_dates check ((starts_on is null) = (ends_on is null) and ends_on >= starts_on)
);
create index if not exists install_bookings_installer_idx on install_bookings (installer_id);
alter table install_bookings enable row level security;

drop policy if exists "Turbine Energy read" on install_bookings;
create policy "Turbine Energy read" on install_bookings for select to authenticated
  using (lower(coalesce(auth.jwt() ->> 'email', '')) like '%@turbineenergyuk.co.uk');
drop policy if exists "Can edit lead insert" on install_bookings;
create policy "Can edit lead insert" on install_bookings for insert to authenticated with check (can_edit_lead(prospect_id));
drop policy if exists "Can edit lead update" on install_bookings;
create policy "Can edit lead update" on install_bookings for update to authenticated
  using (can_edit_lead(prospect_id)) with check (can_edit_lead(prospect_id));
drop policy if exists "Can edit lead delete" on install_bookings;
create policy "Can edit lead delete" on install_bookings for delete to authenticated using (can_edit_lead(prospect_id));

create or replace function install_bookings_check()
returns trigger language plpgsql set search_path = public as $$
declare f installers;
begin
  if tg_op = 'UPDATE' and (new.prospect_id, new.trade) is distinct from (old.prospect_id, old.trade) then
    raise exception 'A booking can''t be moved to another job or trade';
  end if;
  -- Only when the firm is picked or changed, so a booking made before the
  -- firm stopped (or stopped doing that trade) can still have its dates moved.
  if tg_op = 'INSERT' or new.installer_id is distinct from old.installer_id then
    select * into f from installers where id = new.installer_id;
    if not found then raise exception 'That firm isn''t on the installers list'; end if;
    if not f.active then raise exception '% is no longer active', f.name; end if;
    if not new.trade = any (f.trades) then raise exception '% isn''t down as doing that trade', f.name; end if;
  end if;
  new.updated_at := now();
  new.updated_by := lower(auth.jwt() ->> 'email');
  if tg_op = 'UPDATE' then new.created_at := old.created_at; else new.created_at := now(); end if;
  return new;
end $$;
drop trigger if exists trg_install_bookings_check on install_bookings;
create trigger trg_install_bookings_check before insert or update on install_bookings
  for each row execute function install_bookings_check();

-- -- 3. The checklist follows the bookings ------------------------------------
alter table install_checklists add column if not exists extra_tasks text[] not null default '{}';
alter table install_checklists drop constraint if exists install_checklists_extra_tasks_check;
alter table install_checklists add constraint install_checklists_extra_tasks_check
  check (extra_tasks <@ array['scaffold', 'electrician', 'roofer', 'plumber', 'installer', 'kit']);
alter table install_checklists add column if not exists installer_notes text;
alter table install_checklists drop constraint if exists install_checklists_installer_notes_check;
alter table install_checklists add constraint install_checklists_installer_notes_check
  check (char_length(installer_notes) <= 2000);

-- Runs before trg_stamp_install_checklist (triggers fire in name order), so
-- "Updated by" is only stamped when something really changed.
create or replace function install_checklist_follow_bookings()
returns trigger language plpgsql security definer set search_path = public as $$
declare b record;
begin
  for b in select k.trade, k.starts_on, f.name from install_bookings k join installers f on f.id = k.installer_id
            where k.prospect_id = new.prospect_id loop
    new := jsonb_populate_record(new, jsonb_build_object(
      b.trade || '_name', b.name, b.trade || '_done', b.starts_on is not null, b.trade || '_na', false));
  end loop;
  return new;
end $$;
drop trigger if exists trg_follow_bookings on install_checklists;
create trigger trg_follow_bookings before insert or update on install_checklists
  for each row execute function install_checklist_follow_bookings();

create or replace function install_booking_to_checklist()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    -- Update only: when the lead itself is being deleted there is nothing to keep.
    execute format('update install_checklists set %I = null, %I = false where prospect_id = $1',
      old.trade || '_name', old.trade || '_done') using old.prospect_id;
    return old;
  end if;
  insert into install_checklists (prospect_id) values (new.prospect_id)
    on conflict (prospect_id) do update set updated_at = now();   -- the trigger above fills it in
  return new;
end $$;
drop trigger if exists trg_booking_to_checklist on install_bookings;
create trigger trg_booking_to_checklist after insert or update or delete on install_bookings
  for each row execute function install_booking_to_checklist();

create or replace function installers_renamed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update install_checklists set updated_at = now()
   where prospect_id in (select prospect_id from install_bookings where installer_id = new.id);
  return new;
end $$;
drop trigger if exists trg_installers_renamed on installers;
create trigger trg_installers_renamed after update on installers
  for each row when (old.name is distinct from new.name) execute function installers_renamed();

-- -- 4. Saving the Install tab ------------------------------------------------
-- p_rows: only the trades that changed, each
--   { "trade", "was": {firm, from, to, name, done, na}, "now": the same }
-- "was" is what the page had loaded: if it no longer matches, someone else got
-- there first and nothing is saved. name only counts when no firm is booked
-- (kit, and names typed before this). p_extra and p_notes: { "was", "now" } or null.
create or replace function install_plan_save(p_prospect uuid, p_rows jsonb, p_extra jsonb default null, p_notes jsonb default null)
returns void language plpgsql set search_path = public as $$
declare
  c jsonb; b install_bookings; r jsonb; n jsonb; cur jsonb; t text;
begin
  if can_edit_lead(p_prospect) is not true then
    raise exception 'Only a manager or the assigned rep can change this lead';
  end if;
  insert into install_checklists (prospect_id) values (p_prospect) on conflict (prospect_id) do nothing;
  -- Two people saving the same job take turns.
  select to_jsonb(x) into c from install_checklists x where prospect_id = p_prospect for update;

  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    t := r ->> 'trade'; n := r -> 'now';
    if t is null or t not in ('scaffold', 'electrician', 'roofer', 'plumber', 'installer', 'kit') then
      raise exception 'Unknown trade';
    end if;
    b := null;
    select * into b from install_bookings where prospect_id = p_prospect and trade = t;
    cur := jsonb_build_object('firm', b.installer_id, 'from', b.starts_on, 'to', b.ends_on,
      'name', case when b.installer_id is null then c -> (t || '_name') else 'null'::jsonb end,
      'done', c -> (t || '_done'), 'na', c -> (t || '_na'));
    if cur is distinct from r -> 'was' then
      raise exception 'Someone else just changed the % on this job', t;
    end if;

    if n ->> 'firm' is not null and not coalesce((n ->> 'na')::boolean, false) then
      if t = 'kit' then raise exception 'Kit has no firm to book'; end if;
      -- Not one upsert: that would run the new-booking checks on a date change too.
      update install_bookings set installer_id = (n ->> 'firm')::uuid, starts_on = (n ->> 'from')::date, ends_on = (n ->> 'to')::date
       where prospect_id = p_prospect and trade = t;
      if not found then
        insert into install_bookings (prospect_id, trade, installer_id, starts_on, ends_on)
        values (p_prospect, t, (n ->> 'firm')::uuid, (n ->> 'from')::date, (n ->> 'to')::date);
      end if;
    else
      delete from install_bookings where prospect_id = p_prospect and trade = t;
      execute format('update install_checklists set %I = $2, %I = $3, %I = $4 where prospect_id = $1',
        t || '_name', t || '_done', t || '_na')
        using p_prospect, left(nullif(btrim(n ->> 'name'), ''), 200),
          coalesce((n ->> 'done')::boolean, false) and not coalesce((n ->> 'na')::boolean, false),
          coalesce((n ->> 'na')::boolean, false);
    end if;
  end loop;

  if p_extra is not null then
    if c -> 'extra_tasks' is distinct from p_extra -> 'was' then
      raise exception 'Someone else just changed what this job needs';
    end if;
    update install_checklists set extra_tasks = array(select distinct jsonb_array_elements_text(p_extra -> 'now') order by 1)
     where prospect_id = p_prospect;
  end if;
  if p_notes is not null then
    if c -> 'installer_notes' is distinct from p_notes -> 'was' then
      raise exception 'Someone else just changed the notes for installers';
    end if;
    update install_checklists set installer_notes = nullif(btrim(p_notes ->> 'now'), '') where prospect_id = p_prospect;
  end if;
end $$;
revoke all on function install_plan_save(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function install_plan_save(uuid, jsonb, jsonb, jsonb) to authenticated;
-- Only ever run by their triggers.
revoke all on function installers_tidy(), install_bookings_check(), install_checklist_follow_bookings(),
  install_booking_to_checklist(), installers_renamed() from public, anon, authenticated;

-- Check: both tables there with access rules on, and no bookings yet.
select relname, relrowsecurity from pg_class where relname in ('installers', 'install_bookings') order by relname;
