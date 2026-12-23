-- 108: quotes in the new look, stage 3 (agreed with Greg 23 Dec 2026).
-- Run BEFORE the new crm.html and invoices.html go live. Run after 107.
--
-- 1. quote_options.quote_type: solar, ashp, ac or maint (a one-off
--    maintenance job, added by hand each year). The renewable type belongs to
--    the quote; commercial or domestic stays on the lead. Existing quotes are
--    filled in from their name, a small commercial price, or the lead's type.
--
-- 2. quote_options.kit_lines: the kit split by supplier,
--      [{"id": "k1", "supplier": "...", "covers": "panels", "amount": 4000}, ...]
--    kit_price is always their total, so every page that adds up kit_price
--    works as before. Null = not split (kit_price is one figure), which is how
--    every existing quote stays. A page that only knows kit_price can still
--    change it: the split is then dropped rather than left disagreeing.
--
-- 3. suppliers: one list for the kit drop-down. "also" keeps the other ways a
--    supplier writes its name on bills, learned when a bill is filed.
--
-- 4. Final costs: the split is fixed with the other quoted figures at
--    "Contract signed" (job_cost_quotes), a cost line or a bill can say which
--    kit line it's for (kit_line), and all_in lists the costs someone has said
--    "That's all" to. Suppliers often send several bills for one cost: until
--    the bills reach the quoted figure, or somebody says that's all, the
--    quoted figure keeps counting. No commission rule changes here.

-- -- 1 and 2. On the quote ----------------------------------------------------
alter table quote_options add column if not exists quote_type text;
alter table quote_options drop constraint if exists quote_options_quote_type_check;
alter table quote_options add constraint quote_options_quote_type_check
  check (quote_type in ('solar', 'ashp', 'ac', 'maint'));
alter table quote_options add column if not exists kit_lines jsonb;

create or replace function quote_options_kit_lines()
returns trigger language plpgsql set search_path = public
as $$
declare
  k jsonb;
  total numeric := 0;
  tidy jsonb := '[]'::jsonb;
  amt numeric;
  ids text[] := '{}';
begin
  if new.kit_lines is not null and (tg_op = 'INSERT' or new.kit_lines is distinct from old.kit_lines) then
    if jsonb_typeof(new.kit_lines) <> 'array' or jsonb_array_length(new.kit_lines) > 30 then
      raise exception 'The kit list isn''t valid';
    end if;
    for k in select * from jsonb_array_elements(new.kit_lines) loop
      if coalesce(k ->> 'id', '') !~ '^[A-Za-z0-9_-]{1,40}$' or k ->> 'id' = any (ids) then
        raise exception 'The kit list isn''t valid';
      end if;
      amt := round((k ->> 'amount')::numeric, 2);
      if amt is not null and not (amt >= 0 and amt < 10000000) then raise exception 'Check the kit prices'; end if;
      ids := ids || (k ->> 'id');
      total := total + coalesce(amt, 0);
      tidy := tidy || jsonb_build_object('id', k ->> 'id', 'supplier', left(trim(coalesce(k ->> 'supplier', '')), 120),
                                         'covers', left(trim(coalesce(k ->> 'covers', '')), 200), 'amount', amt);
    end loop;
    new.kit_lines := tidy;
    new.kit_price := case when ids = '{}' then null else total end;
  elsif tg_op = 'UPDATE' and new.kit_price is distinct from old.kit_price then
    new.kit_lines := null;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_quote_options_kit_lines on quote_options;
create trigger trg_quote_options_kit_lines before insert or update on quote_options
  for each row execute function quote_options_kit_lines();

-- Existing quotes' types. The history trigger is off for this one step: no
-- figure changes, so it shouldn't add a line to every quote's history.
alter table quote_options disable trigger trg_log_quote_option_change;
update quote_options o set quote_type = case
    when o.label ~* '(annual|inspection|mainten|servic|clean)' then 'maint'
    when p.lead_type = 'commercial' and o.quote_price > 0 and o.quote_price <= 500 then 'maint'
    when o.label ~* '(\mashp\M|heat ?pump|air source)' then 'ashp'
    when o.label ~* '(air ?con|split system)' then 'ac'
    when p.product in ('ashp', 'ac') then p.product
    else 'solar' end
  from prospects p where p.id = o.prospect_id and o.quote_type is null;
alter table quote_options enable trigger trg_log_quote_option_change;

-- -- 3. Suppliers -------------------------------------------------------------
create table if not exists suppliers (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (length(trim(name)) between 2 and 120 and bill_norm_supplier(name) is not null),
  also             text[] not null default '{}',
  created_at       timestamptz not null default now(),
  created_by_email text
);
create unique index if not exists suppliers_one_each on suppliers (bill_norm_supplier(name));
alter table suppliers enable row level security;
drop policy if exists "Turbine Energy read" on suppliers;
create policy "Turbine Energy read" on suppliers for select to authenticated
  using (lower(auth.jwt() ->> 'email') like '%@turbineenergyuk.co.uk');
drop policy if exists "Turbine Energy add" on suppliers;
create policy "Turbine Energy add" on suppliers for insert to authenticated
  with check (lower(auth.jwt() ->> 'email') like '%@turbineenergyuk.co.uk'
              and created_by_email = lower(auth.jwt() ->> 'email') and also = '{}');
-- No update or delete: other names are added by supplier_invoice_file below.
insert into suppliers (name) select distinct supplier from price_suppliers on conflict do nothing;

-- -- 4. Final costs -----------------------------------------------------------
alter table job_cost_quotes add column if not exists quote_type text;
alter table job_cost_quotes add column if not exists kit_lines jsonb;
alter table job_cost_quotes add column if not exists all_in text[] not null default '{}';
alter table job_cost_lines add column if not exists kit_line text;
alter table supplier_invoice_parts add column if not exists kit_line text;
update job_cost_quotes q set quote_type = o.quote_type from quote_options o
 where o.id = q.quote_option_id and q.quote_type is null;

-- As 095, plus the type and the kit split.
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
                               roofer_cost, mcs_cost, fuel_cost, commission_cost, heat_loss_epc_cost, plumbing_cost, quote_type, kit_lines)
    select o.id, o.prospect_id, o.label, o.quote_price, o.kit_price, o.scaffold_price, o.electrical_cost,
           o.roofer_cost, o.mcs_cost, o.fuel_cost, o.commission_cost, o.heat_loss_epc_cost, o.plumbing_cost, o.quote_type, o.kit_lines
      from quote_options o
     where o.prospect_id = p_prospect and o.is_selected and o.deleted_at is null
    on conflict do nothing;
end;
$$;
revoke all on function job_costs_fix(uuid) from public, anon, authenticated;

-- As 095, plus kit_line: it must be on the signed quote, and can't change.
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
    if new.kit_line is not null and (new.cost_key <> 'kit_price' or not exists (
         select 1 from job_cost_quotes q, jsonb_array_elements(coalesce(q.kit_lines, '[]'::jsonb)) k
          where q.quote_option_id = new.quote_option_id and k ->> 'id' = new.kit_line)) then
      raise exception 'That kit line isn''t on the signed quote. Reload the page and try again';
    end if;
    new.created_at := now(); new.created_by_email := who; new.deleted_at := null; new.deleted_by_email := null;
  else
    if new.prospect_id <> old.prospect_id or new.quote_option_id <> old.quote_option_id or new.cost_key <> old.cost_key
       or new.kit_line is distinct from old.kit_line then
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

-- "That's all" for one cost, or take it back. p_row is a cost key, or
-- "kit_price:<kit line id>".
create or replace function job_cost_all_in(p_option uuid, p_row text, p_on boolean)
returns void language plpgsql volatile security definer set search_path = public
as $$
begin
  if not can_do_costs() then raise exception 'Only a manager or accounts can do this'; end if;
  if p_on is null or coalesce(p_row, '') !~ '^[a-z_]{3,40}(:[A-Za-z0-9_-]{1,40})?$' then raise exception 'Unknown cost'; end if;
  if exists (select 1 from job_cost_quotes q join job_costs j on j.prospect_id = q.prospect_id
              where q.quote_option_id = p_option and j.costs_final) then
    raise exception 'This job''s costs are marked Final. Untick Final first';
  end if;
  update job_cost_quotes set all_in = array_remove(all_in, p_row) || case when p_on then array[p_row] else '{}'::text[] end
   where quote_option_id = p_option;
  if not found then raise exception 'This quote isn''t fixed yet'; end if;
end;
$$;
revoke all on function job_cost_all_in(uuid, text, boolean) from public, anon;
grant execute on function job_cost_all_in(uuid, text, boolean) to authenticated;

-- As 102, plus which kit line a job part is for, and learning suppliers' other names.
create or replace function supplier_invoice_file(
  p_invoice uuid, p_supplier text, p_ref text, p_date date, p_gross numeric, p_parts jsonb)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare
  inv supplier_invoices;
  part jsonb;
  total numeric := 0;
  n int := 0;
  v_line uuid;
  v_key text;
  v_desc text;
  v_kit text;
  other supplier_invoices;
  who text := lower(auth.jwt() ->> 'email');
begin
  if not can_do_costs() then raise exception 'Only a manager or accounts can file bills'; end if;
  select * into inv from supplier_invoices where id = p_invoice for update;
  if not found then raise exception 'That bill no longer exists'; end if;
  if inv.status = 'reading' then raise exception 'This bill is still being read. Try again in a minute'; end if;
  if length(trim(coalesce(p_supplier, ''))) = 0 then raise exception 'Enter the supplier'; end if;
  select * into other from supplier_invoices o
   where o.id <> p_invoice and o.status = 'filed'
     and bill_norm_supplier(o.supplier) = bill_norm_supplier(p_supplier)
     and bill_norm_ref(o.invoice_ref) = bill_norm_ref(p_ref)
     and (o.doc_kind is not distinct from 'credit note') = (inv.doc_kind is not distinct from 'credit note')
   limit 1;
  if found then
    raise exception 'Already filed: %. It can''t be filed twice. If it''s the same bill, press Duplicate',
      other.supplier || ' ' || other.invoice_ref || coalesce(', dated ' || to_char(other.invoice_date, 'DD Mon YYYY'), '');
  end if;
  if p_gross is null then raise exception 'Enter the total including VAT'; end if;
  if jsonb_typeof(p_parts) <> 'array' or jsonb_array_length(p_parts) = 0 then raise exception 'Say where the bill goes'; end if;
  for part in select * from jsonb_array_elements(p_parts) loop
    total := total + coalesce((part ->> 'amount')::numeric, 0);
  end loop;
  if round(total, 2) <> round(p_gross, 2) then
    raise exception 'The parts add up to %, but the bill is %', round(total, 2), round(p_gross, 2);
  end if;

  -- Take off what an earlier filing of this bill put on jobs.
  update job_cost_lines set deleted_at = now() where supplier_invoice_id = p_invoice and deleted_at is null;
  delete from supplier_invoice_parts where invoice_id = p_invoice;

  for part in select * from jsonb_array_elements(p_parts) loop
    n := n + 1;
    v_desc := nullif(trim(coalesce(part ->> 'description', '')), '');
    if part ->> 'kind' = 'job' then
      v_key := part ->> 'cost_key';
      v_kit := case when v_key = 'kit_price' then nullif(part ->> 'kit_line', '') end;
      if v_key not in ('kit_price', 'scaffold_price', 'electrical_cost', 'roofer_cost', 'plumbing_cost',
                       'heat_loss_epc_cost', 'mcs_cost', 'fuel_cost', 'extra_materials', 'extra_labour', 'extra_other') then
        raise exception 'Choose which cost the bill is for';
      end if;
      if not exists (select 1 from job_cost_quotes q where q.quote_option_id = (part ->> 'quote_option_id')::uuid
                      and q.prospect_id = (part ->> 'prospect_id')::uuid) then
        raise exception 'That job has no signed contract yet, so its costs can''t be entered';
      end if;
      if nullif(part ->> 'replace_line_id', '') is not null then
        update job_cost_lines set deleted_at = now()
         where id = (part ->> 'replace_line_id')::uuid and deleted_at is null and supplier_invoice_id is null
           and quote_option_id = (part ->> 'quote_option_id')::uuid and cost_key = v_key;
        if not found then raise exception 'The cost line it replaces has changed. Reload the page and try again'; end if;
      end if;
      if v_key like 'extra\_%' and length(coalesce(v_desc, '')) < 3 then
        v_desc := left(trim(p_supplier) || coalesce(' ' || nullif(trim(p_ref), ''), ''), 300);
      end if;
      insert into job_cost_lines (prospect_id, quote_option_id, cost_key, description, supplier, amount,
                                  invoice_status, invoice_ref, supplier_invoice_id, kit_line)
      values ((part ->> 'prospect_id')::uuid, (part ->> 'quote_option_id')::uuid, v_key, v_desc, left(trim(p_supplier), 120),
              round((part ->> 'amount')::numeric, 2), 'in', left(nullif(trim(p_ref), ''), 60), p_invoice, v_kit)
      returning id into v_line;
      insert into supplier_invoice_parts (invoice_id, position, kind, prospect_id, quote_option_id, cost_key, job_cost_line_id, description, kit_line, amount)
      values (p_invoice, n, 'job', (part ->> 'prospect_id')::uuid, (part ->> 'quote_option_id')::uuid, v_key, v_line, v_desc, v_kit,
              round((part ->> 'amount')::numeric, 2));
      -- Remember how this supplier writes its name on its bills.
      if v_kit is not null then
        update suppliers s set also = s.also || left(trim(p_supplier), 120)
          from job_cost_quotes q, jsonb_array_elements(q.kit_lines) k
         where q.quote_option_id = (part ->> 'quote_option_id')::uuid and k ->> 'id' = v_kit
           and bill_norm_supplier(s.name) = bill_norm_supplier(k ->> 'supplier')
           and bill_norm_supplier(p_supplier) is not null
           and bill_norm_supplier(p_supplier) <> bill_norm_supplier(s.name)
           and not exists (select 1 from unnest(s.also) a where bill_norm_supplier(a) = bill_norm_supplier(p_supplier));
      end if;
    elsif part ->> 'kind' = 'overhead' then
      insert into supplier_invoice_parts (invoice_id, position, kind, overhead, description, amount)
      values (p_invoice, n, 'overhead', left(trim(part ->> 'overhead'), 60), v_desc, round((part ->> 'amount')::numeric, 2));
    else
      raise exception 'Each part is a job or an overhead';
    end if;
  end loop;

  update supplier_invoices
     set supplier = left(trim(p_supplier), 120), invoice_ref = left(nullif(trim(p_ref), ''), 60),
         invoice_date = p_date, gross_amount = round(p_gross, 2),
         status = 'filed', filed_at = now(), filed_by = who
   where id = p_invoice;
end;
$$;
revoke all on function supplier_invoice_file(uuid, text, text, date, numeric, jsonb) from public, anon;
grant execute on function supplier_invoice_file(uuid, text, text, date, numeric, jsonb) to authenticated;

-- ── Undo for "Quote sent" set by mail-sync ─────────────────────────────────
-- mail-sync moves a lead to Quote sent when the quote's own PDF was emailed to
-- the customer. Its entries have employee 'CRM' and no email; only those can
-- be taken back, by whoever may change the lead.
create or replace function undo_auto_quote_sent(p_contact uuid)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare v_prospect uuid;
begin
  select prospect_id into v_prospect from prospect_contacts
   where id = p_contact and employee = 'CRM' and employee_email is null and outcome = 'Quote Sent';
  if v_prospect is null then raise exception 'That entry can''t be undone'; end if;
  if not can_edit_lead(v_prospect) then raise exception 'Only a manager or the assigned rep can change this lead'; end if;
  delete from prospect_contacts where id = p_contact;
end;
$$;
revoke all on function undo_auto_quote_sent(uuid) from public, anon;
grant execute on function undo_auto_quote_sent(uuid) to authenticated;

-- Check: every quote has a type, and how many of each
select coalesce(quote_type, 'MISSING') as quote_type, count(*) as quotes,
       (select count(*) from suppliers) as suppliers
  from quote_options group by 1 order by 1;
