-- 112: installer firms' logins, and what the installers' app can reach (new
-- look stage 4B, Greg, 2026-12-24). Run 111 first. Safe to run twice.
--
-- An installer's login can open NO table. The app only calls the functions in
-- part 3, and each one starts from current_installer(). They give a firm its
-- own booked jobs: customer name and address, its days, the office's notes,
-- and photos (the site survey ones and its own). Never phone, email, prices
-- or vulnerability notes (Greg).

do $$
begin
  if to_regclass('public.install_bookings') is null then
    raise exception 'Run 111_installers_and_bookings.sql first';
  end if;
end $$;

-- -- 1. Logins ----------------------------------------------------------------
-- One per firm. Written only by the installer-login function; there is no
-- write rule here on purpose. Tied by account id, not by email.
create table if not exists installer_logins (
  installer_id  uuid primary key references installers(id) on delete cascade,
  auth_user_id  uuid not null unique references auth.users(id) on delete cascade,
  email         text not null,
  is_on         boolean not null default true,
  set_at        timestamptz not null default now(),
  set_by        text
);
alter table installer_logins enable row level security;
drop policy if exists "Manager read" on installer_logins;
create policy "Manager read" on installer_logins for select to authenticated using (is_manager());

-- Saves a login and signs out every phone using it, in one go. p_on null
-- (a new password) leaves an existing login on or off as it was.
create or replace function installer_login_save(p_installer uuid, p_user uuid, p_email text, p_on boolean, p_by text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into installer_logins (installer_id, auth_user_id, email, is_on, set_at, set_by)
  values (p_installer, p_user, lower(p_email), coalesce(p_on, true), now(), p_by)
  on conflict (installer_id) do update set auth_user_id = excluded.auth_user_id, email = excluded.email,
    is_on = coalesce(p_on, installer_logins.is_on), set_at = excluded.set_at, set_by = excluded.set_by;
  delete from auth.sessions where user_id = p_user;
end $$;
revoke all on function installer_login_save(uuid, uuid, text, boolean, text) from public, anon, authenticated;
grant execute on function installer_login_save(uuid, uuid, text, boolean, text) to service_role;

-- The signed-in firm, or null. The session must still exist, so switching a
-- login off or changing its password works at once, not when the pass expires.
-- The account must still have the email the office set: whoever holds the login
-- could change it with Supabase directly, and then access stops.
create or replace function current_installer()
returns uuid language sql stable security definer set search_path = public as $$
  select l.installer_id
    from installer_logins l join installers f on f.id = l.installer_id
    join auth.users u on u.id = l.auth_user_id and lower(u.email) = l.email
   where l.auth_user_id = auth.uid() and l.is_on and f.active
     and exists (select 1 from auth.sessions s where s.user_id = l.auth_user_id and s.id::text = auth.jwt() ->> 'session_id')
$$;

create or replace function require_installer()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v uuid := current_installer();
begin
  if v is null then raise exception 'This login isn''t active' using errcode = '42501'; end if;
  return v;
end $$;

-- -- 2. What a firm's work adds to a job ----------------------------------------
alter table install_bookings add column if not exists finished_at timestamptz;

alter table lead_documents add column if not exists installer_id uuid references installers(id);
alter table lead_documents add column if not exists taken_at timestamptz;
alter table lead_documents add column if not exists taken_lat double precision;
alter table lead_documents add column if not exists taken_lng double precision;
create unique index if not exists lead_documents_installer_path_key on lead_documents (storage_path) where installer_id is not null;

-- Only installer_add_photo can say a photo came from a firm.
create or replace function lead_documents_keep_installer()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.installer_id := case when tg_op = 'UPDATE' then old.installer_id end;
  end if;
  return new;
end $$;
drop trigger if exists trg_keep_installer on lead_documents;
create trigger trg_keep_installer before insert or update on lead_documents
  for each row execute function lead_documents_keep_installer();

-- As in 111, plus: a new firm on the booking hasn't finished yet.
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
    new.finished_at := null;
  end if;
  new.updated_at := now();
  new.updated_by := lower(auth.jwt() ->> 'email');
  if tg_op = 'UPDATE' then new.created_at := old.created_at; else new.created_at := now(); end if;
  return new;
end $$;

-- -- 3. What the app can ask for ------------------------------------------------
-- A firm's bookings it can open now: dated, up to 14 days after the last day,
-- and not on a lead that was deleted or closed. Closed = the outcomes with
-- stage lost, bad or later in shared/contact-outcome-config.js.
create or replace function installer_open_bookings(p_installer uuid)
returns setof install_bookings language sql stable security definer set search_path = public as $$
  select b.*
    from install_bookings b join prospects p on p.id = b.prospect_id
   where b.installer_id = p_installer and b.starts_on is not null
     and (now() at time zone 'Europe/London')::date <= b.ends_on + 14
     and p.deleted_at is null
     and coalesce((select c.outcome from prospect_contacts c where c.prospect_id = p.id and c.deleted_at is null
                    order by c.contacted_at desc, c.id limit 1), '') not in
       ('Not Interested', 'Already Has Solar', 'Enquiring Only', 'Not Suitable', 'Lost On Price', 'Lost To Competitor', 'Cancelled',
        'Invalid Details', 'Duplicate', 'Never Enquired', 'Unreachable', 'Recontact Later')
$$;
create or replace function installer_can_see(p_job uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from installer_open_bookings(current_installer()) b where b.prospect_id = p_job)
$$;

create or replace function installer_me()
returns table (id uuid, name text) language sql stable security definer set search_path = public as $$
  select f.id, f.name from installers f where f.id = require_installer()
$$;

create or replace function installer_jobs()
returns table (job_id uuid, trade text, starts_on date, ends_on date, finished_at timestamptz,
               customer_name text, address text, postcode text, job_types text[], notes text)
language sql stable security definer set search_path = public as $$
  select b.prospect_id, b.trade, b.starts_on, b.ends_on, b.finished_at, p.customer_name, p.address, p.postcode,
         array(select distinct o.quote_type from quote_options o
                where o.prospect_id = p.id and o.is_selected and o.deleted_at is null and o.quote_type is not null order by 1),
         (select c.installer_notes from install_checklists c where c.prospect_id = p.id)
    from installer_open_bookings(require_installer()) b join prospects p on p.id = b.prospect_id
   order by b.starts_on, b.ends_on, p.customer_name, b.trade
$$;

-- The one rule for which photos a firm can see on a job it can open.
create or replace function installer_photo_rows(p_installer uuid, p_job uuid)
returns setof lead_documents language sql stable security definer set search_path = public as $$
  select * from lead_documents d
   where d.prospect_id = p_job and d.deleted_at is null
     and d.file_name ~* '\.(jpe?g|jfif|png|heic|webp)$'
     and (d.category in ('survey_roof', 'survey_electrical', 'survey_other') or d.installer_id = p_installer)
$$;

create or replace function installer_photos(p_job uuid)
returns table (id uuid, folder text, path text, taken_at timestamptz, mine boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v uuid := require_installer();
begin
  if not installer_can_see(p_job) then raise exception 'This job isn''t on your list any more'; end if;
  return query select d.id, d.category, d.storage_path, coalesce(d.taken_at, d.uploaded_at), d.installer_id is not distinct from v
    from installer_photo_rows(v, p_job) d order by coalesce(d.taken_at, d.uploaded_at);
end $$;

-- <job>/installer/<firm>/<photo>.jpg on a job this firm can open.
create or replace function installer_own_path(p_name text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v uuid := current_installer();
begin
  if v is null or p_name !~ '^[0-9a-f-]{36}/installer/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' then return false; end if;
  return split_part(p_name, '/', 3) = v::text and installer_can_see(split_part(p_name, '/', 1)::uuid);
exception when invalid_text_representation then return false;
end $$;

create or replace function installer_can_read_file(p_name text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v uuid := current_installer(); d lead_documents;
begin
  if v is null then return false; end if;
  -- Its own file before the photo is saved on the lead; after that the row decides.
  select * into d from lead_documents where storage_path = p_name order by deleted_at nulls first limit 1;
  if not found then return installer_own_path(p_name); end if;
  return installer_can_see(d.prospect_id) and exists (select 1 from installer_photo_rows(v, d.prospect_id) r where r.id = d.id);
end $$;

-- Sending the same photo again gives back the first one, so a retry never doubles.
create or replace function installer_add_photo(p_job uuid, p_path text, p_folder text, p_taken_at timestamptz default null,
                                               p_lat double precision default null, p_lng double precision default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid := require_installer(); v_id uuid; v_taken timestamptz := least(coalesce(p_taken_at, now()), now()); v_size bigint;
begin
  if not installer_own_path(p_path) or split_part(p_path, '/', 1) <> p_job::text then
    raise exception 'This job isn''t on your list any more';
  end if;
  if p_folder is null or p_folder not in ('install_roof', 'install_electrical', 'install_other') then raise exception 'Pick a folder'; end if;
  select id into v_id from lead_documents where storage_path = p_path and installer_id = v;
  if found then return v_id; end if;
  select (o.metadata ->> 'size')::bigint into v_size from storage.objects o where o.bucket_id = 'proposals' and o.name = p_path;
  if not found then raise exception 'The photo didn''t upload. Try again'; end if;
  if (select count(*) from lead_documents where prospect_id = p_job and installer_id = v) >= 200 then
    raise exception 'This job already has 200 of your photos';
  end if;
  insert into lead_documents (prospect_id, file_name, storage_path, file_size_bytes, uploaded_by, category, installer_id, taken_at, taken_lat, taken_lng)
  select p_job, to_char(v_taken at time zone 'Europe/London', 'YYYY-MM-DD HH24.MI.SS') || '.jpg', p_path, v_size, f.name, p_folder, v, v_taken,
         case when p_lat between -90 and 90 and p_lng between -180 and 180 then p_lat end,
         case when p_lat between -90 and 90 and p_lng between -180 and 180 then p_lng end
    from installers f where f.id = v
  on conflict (storage_path) where installer_id is not null do nothing
  returning id into v_id;
  if v_id is null then select id into v_id from lead_documents where storage_path = p_path and installer_id = v; end if;
  return v_id;
end $$;

create or replace function installer_set_finished(p_job uuid, p_trade text, p_finished boolean)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v uuid := require_installer(); v_at timestamptz;
begin
  if not exists (select 1 from installer_open_bookings(v) b where b.prospect_id = p_job and b.trade = p_trade) then
    raise exception 'This job isn''t on your list any more';
  end if;
  update install_bookings set finished_at = case when p_finished then coalesce(finished_at, now()) end
   where prospect_id = p_job and trade = p_trade and installer_id = v returning finished_at into v_at;
  return v_at;
end $$;

-- -- 4. Photo files -------------------------------------------------------------
-- Read what installer_photos lists; add to its own folder. No change or delete.
drop policy if exists "Installer read photos" on storage.objects;
create policy "Installer read photos" on storage.objects for select to authenticated
  using (bucket_id = 'proposals' and installer_can_read_file(name));
drop policy if exists "Installer add photos" on storage.objects;
create policy "Installer add photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'proposals' and installer_own_path(name));

-- -- 5. Who can call what -------------------------------------------------------
revoke all on function current_installer(), require_installer(), installer_open_bookings(uuid), installer_photo_rows(uuid, uuid),
  installer_can_see(uuid), lead_documents_keep_installer() from public, anon, authenticated;
revoke all on function installer_me(), installer_jobs(), installer_photos(uuid), installer_own_path(text), installer_can_read_file(text),
  installer_add_photo(uuid, text, text, timestamptz, double precision, double precision), installer_set_finished(uuid, text, boolean)
  from public, anon;
grant execute on function installer_me(), installer_jobs(), installer_photos(uuid), installer_own_path(text), installer_can_read_file(text),
  installer_add_photo(uuid, text, text, timestamptz, double precision, double precision), installer_set_finished(uuid, text, boolean)
  to authenticated;

-- Check: one row, rules on, and no logins yet.
select relname, relrowsecurity, (select count(*) from installer_logins) as logins from pg_class where relname = 'installer_logins';
