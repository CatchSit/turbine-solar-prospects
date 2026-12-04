-- 095: Final costs on won jobs, and an Accounts role for Jackie
-- (Greg, 2026-12-04). Run after 094.
--
-- 1. Accounts role. accounts_users lists who does the accounts (Jackie).
--    is_accounts() is the check. Accounts can read the Prices page and the
--    commission claims, and enter final costs. They keep their normal rep
--    rights on leads assigned to them. Managers can do everything accounts
--    can.
--
-- 2. Quoted figures are fixed (job_cost_quotes) for each selected quote
--    option once "Contract signed, deposit paid" or any later won stage is
--    logged, or when an option is selected on a job that's already that
--    far. Editing the quote afterwards doesn't change them. Jobs already
--    that far are fixed from today's figures when this runs.
--
-- 3. job_cost_lines: what the job really cost. One or more lines per cost
--    (for example the kit split across two suppliers), plus extras
--    (materials, labour, other) that weren't on the quote. A cost with no
--    lines is taken as costing what was quoted. Amounts are what the quote
--    costs are entered as (including VAT, Greg 2026-12-04). Extras need a
--    description so nobody adds the same cost twice. Each line says
--    whether its invoice is in. The commission line is managers only, like
--    commission on the quote (061).
--
-- 4. job_costs: one row per job (lead): "all costs in" (Final).
--
-- 5. commission_job_state (094) uses the final commission when a manager
--    has entered one, so the rep claims the changed figure. A claim already
--    sent in shows the change to the approving manager, who approves it or
--    sends it back (084).
--
-- Everyone signed in can read final costs (reps see costs as they do on the
-- quote); only managers and accounts change them. Nothing is ever deleted:
-- a removed line gets deleted_at.

-- -- 1. Accounts -------------------------------------------------------------
create table if not exists accounts_users (
  email text primary key check (email = lower(email))
);
alter table accounts_users enable row level security;
drop policy if exists "Turbine Energy read" on accounts_users;
create policy "Turbine Energy read" on accounts_users for select to authenticated using (true);
insert into accounts_users (email) values ('jackie@turbineenergyuk.co.uk') on conflict do nothing;

create or replace function is_accounts()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from accounts_users where email = lower(auth.jwt() ->> 'email')); $$;
grant execute on function is_accounts() to authenticated;

create or replace function can_do_costs()
returns boolean language sql stable security definer set search_path = public
as $$ select is_manager() or is_accounts(); $$;
grant execute on function can_do_costs() to authenticated;

-- Accounts read the Prices page and the commission claims.
drop policy if exists "Manager read" on price_lines;
create policy "Manager read" on price_lines for select to authenticated using (can_do_costs());
drop policy if exists "Manager read" on price_documents;
create policy "Manager read" on price_documents for select to authenticated using (can_do_costs());

drop policy if exists "Manager or own read" on quote_option_commission;
create policy "Manager or own read" on quote_option_commission for select to authenticated
  using (can_do_costs() or lower(assigned_to_email) = lower(auth.jwt() ->> 'email'));
drop policy if exists "Own or manager read" on commission_people;
create policy "Own or manager read" on commission_people for select to authenticated
  using (can_do_costs() or email = lower(auth.jwt() ->> 'email'));
drop policy if exists "Own or manager read" on commission_claims;
create policy "Own or manager read" on commission_claims for select to authenticated
  using (can_do_costs() or email = lower(auth.jwt() ->> 'email'));
drop policy if exists "Own or manager read" on commission_claim_lines;
create policy "Own or manager read" on commission_claim_lines for select to authenticated
  using (can_do_costs() or exists (select 1 from commission_claims c
                                    where c.id = claim_id and c.email = lower(auth.jwt() ->> 'email')));

-- -- 2. Quoted figures, fixed -------------------------------------------------
create table if not exists job_cost_quotes (
  quote_option_id    uuid primary key references quote_options(id),
  prospect_id        uuid not null references prospects(id),
  fixed_at           timestamptz not null default now(),
  label              text,
  quote_price        numeric(12,2),
  kit_price          numeric(12,2),
  scaffold_price     numeric(12,2),
  electrical_cost    numeric(12,2),
  roofer_cost        numeric(12,2),
  mcs_cost           numeric(12,2),
  fuel_cost          numeric(12,2),
  commission_cost    numeric(12,2),
  heat_loss_epc_cost numeric(12,2),
  plumbing_cost      numeric(12,2)
);
create index if not exists job_cost_quotes_prospect_idx on job_cost_quotes (prospect_id);
alter table job_cost_quotes enable row level security;
drop policy if exists "Turbine Energy read" on job_cost_quotes;
create policy "Turbine Energy read" on job_cost_quotes for select to authenticated using (true);
-- No insert/update/delete policies: only the functions below write here.

-- -- 4. One row per job --------------------------------------------------------
create table if not exists job_costs (
  prospect_id      uuid primary key references prospects(id),
  lead_cost        numeric(10,2),             -- what the lead cost when the job was fixed
  costs_final      boolean not null default false,
  final_at         timestamptz,
  final_by         text,
  created_at       timestamptz not null default now()
);
alter table job_costs enable row level security;
drop policy if exists "Turbine Energy read" on job_costs;
create policy "Turbine Energy read" on job_costs for select to authenticated using (true);

-- Won stages from "Contract signed" on.
create or replace function job_costs_fixable_outcome(p_outcome text)
returns boolean language sql immutable
as $$ select p_outcome in ('Contract Signed', 'DNO Submitted', 'DNO Approved', 'Scheduled for Install', 'Completed', 'Job Closed'); $$;

-- Fix the quoted figures of every selected option of a job that isn't fixed yet.
create or replace function job_costs_fix(p_prospect uuid)
returns void language plpgsql volatile security definer set search_path = public
as $$
begin
  if not exists (select 1 from prospect_contacts c where c.prospect_id = p_prospect and c.deleted_at is null
                  and job_costs_fixable_outcome(c.outcome)) then
    return;
  end if;
  insert into job_costs (prospect_id, lead_cost)
    select p.id, p.lead_cost from prospects p where p.id = p_prospect
    on conflict do nothing;
  insert into job_cost_quotes (quote_option_id, prospect_id, label, quote_price, kit_price, scaffold_price, electrical_cost,
                               roofer_cost, mcs_cost, fuel_cost, commission_cost, heat_loss_epc_cost, plumbing_cost)
    select o.id, o.prospect_id, o.label, o.quote_price, o.kit_price, o.scaffold_price, o.electrical_cost,
           o.roofer_cost, o.mcs_cost, o.fuel_cost, o.commission_cost, o.heat_loss_epc_cost, o.plumbing_cost
      from quote_options o
     where o.prospect_id = p_prospect and o.is_selected and o.deleted_at is null
    on conflict do nothing;
end;
$$;
revoke all on function job_costs_fix(uuid) from public, anon, authenticated;

create or replace function job_costs_fix_on_contact()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if job_costs_fixable_outcome(new.outcome) then perform job_costs_fix(new.prospect_id); end if;
  return new;
end;
$$;
drop trigger if exists trg_job_costs_fix_on_contact on prospect_contacts;
create trigger trg_job_costs_fix_on_contact after insert on prospect_contacts
  for each row execute function job_costs_fix_on_contact();

create or replace function job_costs_fix_on_select()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.is_selected and not coalesce(old.is_selected, false) then perform job_costs_fix(new.prospect_id); end if;
  return new;
end;
$$;
drop trigger if exists trg_job_costs_fix_on_select on quote_options;
create trigger trg_job_costs_fix_on_select after update of is_selected on quote_options
  for each row execute function job_costs_fix_on_select();

-- -- 3. What the job really cost ----------------------------------------------
create table if not exists job_cost_lines (
  id               uuid primary key default gen_random_uuid(),
  prospect_id      uuid not null references prospects(id),
  quote_option_id  uuid not null references quote_options(id),
  cost_key         text not null check (cost_key in (
                     'kit_price', 'scaffold_price', 'electrical_cost', 'roofer_cost', 'mcs_cost', 'fuel_cost',
                     'commission_cost', 'heat_loss_epc_cost', 'plumbing_cost',
                     'extra_materials', 'extra_labour', 'extra_other')),
  description      text check (length(description) <= 300),
  supplier         text check (length(supplier) <= 120),
  amount           numeric(12,2) not null check (amount > -1000000 and amount < 1000000),
  invoice_status   text not null default 'not_in' check (invoice_status in ('not_in', 'in', 'none_needed')),
  invoice_ref      text check (length(invoice_ref) <= 60),
  created_at       timestamptz not null default now(),
  created_by_email text,
  updated_at       timestamptz not null default now(),
  updated_by_email text,
  deleted_at       timestamptz,
  deleted_by_email text,
  constraint job_cost_lines_extra_described check (
    cost_key not like 'extra\_%' or length(trim(coalesce(description, ''))) >= 3)
);
create index if not exists job_cost_lines_prospect_idx on job_cost_lines (prospect_id) where deleted_at is null;
create index if not exists job_cost_lines_option_idx on job_cost_lines (quote_option_id) where deleted_at is null;
alter table job_cost_lines enable row level security;
drop policy if exists "Turbine Energy read" on job_cost_lines;
create policy "Turbine Energy read" on job_cost_lines for select to authenticated using (true);
drop policy if exists "Costs insert" on job_cost_lines;
create policy "Costs insert" on job_cost_lines for insert to authenticated with check (can_do_costs());
drop policy if exists "Costs update" on job_cost_lines;
create policy "Costs update" on job_cost_lines for update to authenticated using (can_do_costs()) with check (can_do_costs());
-- No delete policy: removing sets deleted_at.

-- Stamps who and when; the option must belong to the job and be fixed;
-- the commission line is managers only; a Final job is locked.
create or replace function job_cost_lines_guard()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  who text := lower(auth.jwt() ->> 'email');
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from job_cost_quotes q where q.quote_option_id = new.quote_option_id and q.prospect_id = new.prospect_id) then
      raise exception 'This quote isn''t fixed yet. Costs can be entered once the contract is signed';
    end if;
    new.created_at := now(); new.created_by_email := who; new.deleted_at := null; new.deleted_by_email := null;
  else
    if new.prospect_id <> old.prospect_id or new.quote_option_id <> old.quote_option_id or new.cost_key <> old.cost_key then
      raise exception 'A cost line can''t move to another job or cost';
    end if;
    new.created_at := old.created_at; new.created_by_email := old.created_by_email;
    if new.deleted_at is not null and old.deleted_at is null then new.deleted_by_email := who; new.deleted_at := now(); end if;
    if new.deleted_at is null and old.deleted_at is not null then raise exception 'A removed cost line can''t be brought back. Add it again'; end if;
  end if;
  if who is not null and new.cost_key = 'commission_cost' and not is_manager() then
    raise exception 'Only a manager can change commission';
  end if;
  if who is not null and exists (select 1 from job_costs j where j.prospect_id = new.prospect_id and j.costs_final) then
    raise exception 'This job''s costs are marked Final. Untick Final first';
  end if;
  new.updated_at := now(); new.updated_by_email := who;
  return new;
end;
$$;
drop trigger if exists trg_job_cost_lines_guard on job_cost_lines;
create trigger trg_job_cost_lines_guard before insert or update on job_cost_lines
  for each row execute function job_cost_lines_guard();

-- Mark a job's costs Final, or take it back off.
create or replace function job_costs_set_final(p_prospect uuid, p_final boolean)
returns void language plpgsql volatile security definer set search_path = public
as $$
begin
  if not can_do_costs() then raise exception 'Only a manager or accounts can do this'; end if;
  update job_costs set costs_final = p_final,
         final_at = case when p_final then now() end,
         final_by = case when p_final then lower(auth.jwt() ->> 'email') end
   where prospect_id = p_prospect;
  if not found then raise exception 'This job has no fixed quote yet'; end if;
end;
$$;
revoke all on function job_costs_set_final(uuid, boolean) from public, anon;
grant execute on function job_costs_set_final(uuid, boolean) to authenticated;

-- -- 5. Commission follows the final figure -------------------------------------
-- As 094, but each selected option's commission is its final commission
-- line(s) when a manager has entered one.
create or replace function commission_job_state(p_prospect uuid)
returns table (quote_option_id uuid, person text, amount numeric, paid_at timestamptz, paid_by text, reason text)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_option uuid; v_person text; v_amount numeric; v_paid timestamptz; v_by text;
  v_lost timestamptz; v_deleted boolean; v_undone timestamptz; v_people int;
begin
  select o.id into v_option
    from quote_options o
   where o.prospect_id = p_prospect and o.is_selected and o.deleted_at is null
   order by (o.id = (select l.quote_option_id from commission_claim_lines l
                      where l.prospect_id = p_prospect and l.live limit 1)) desc nulls last,
            o.position nulls last, o.created_at, o.id
   limit 1;
  select sum(coalesce(fl.amount, o.commission_cost)), count(distinct lower(trim(q.assigned_to_email))), min(lower(trim(q.assigned_to_email)))
    into v_amount, v_people, v_person
    from quote_options o
    left join quote_option_commission q on q.quote_option_id = o.id
    left join lateral (select sum(l.amount) as amount from job_cost_lines l
                        where l.quote_option_id = o.id and l.cost_key = 'commission_cost' and l.deleted_at is null
                       having count(*) > 0) fl on true
   where o.prospect_id = p_prospect and o.is_selected and o.deleted_at is null;

  select c.contacted_at, coalesce(nullif(c.employee_email, ''), c.employee)
    into v_paid, v_by
    from prospect_contacts c
   where c.prospect_id = p_prospect and c.outcome = 'Job Closed' and c.deleted_at is null and c.contacted_at <= now()
   order by c.contacted_at desc limit 1;
  select max(c.contacted_at) into v_lost from prospect_contacts c
   where c.prospect_id = p_prospect and commission_is_lost(c.outcome) and c.deleted_at is null;
  select max(c.contacted_at) into v_undone from prospect_contacts c
   where c.prospect_id = p_prospect and c.deleted_at is null
     and c.outcome in ('Converted', 'Contract Signed', 'DNO Submitted', 'DNO Approved', 'Scheduled for Install', 'Completed');
  if v_paid is not null and v_undone >= v_paid then
    v_paid := null; v_by := null;
  end if;
  select p.deleted_at is not null into v_deleted from prospects p where p.id = p_prospect;

  return query select v_option, v_person, v_amount, v_paid, v_by,
    case when v_deleted is distinct from false then 'deleted'
         when v_paid is null then 'not_paid'
         when v_lost >= v_paid then 'cancelled'
         when v_option is null then 'no_option'
         when v_people > 1 then 'mixed_person'
         when v_person is null then 'no_person'
         when v_amount is null or not (v_amount >= 0.01 and v_amount < 1000000) then 'no_amount'
    end;
end;
$$;
revoke all on function commission_job_state(uuid) from public, anon, authenticated;

-- -- Fix every job already at Contract signed or later --------------------------
select job_costs_fix(p.id) from prospects p
 where p.deleted_at is null
   and exists (select 1 from prospect_contacts c where c.prospect_id = p.id and c.deleted_at is null and job_costs_fixable_outcome(c.outcome));

-- Check: jobs fixed, and how many quote options
select count(*) as jobs, (select count(*) from job_cost_quotes) as quote_options from job_costs;
