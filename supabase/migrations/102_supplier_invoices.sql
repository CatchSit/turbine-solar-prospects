-- 102: Invoices page - our supplier bills (Greg 2026-12-04 plan, Part B;
-- built 2026-12-14). Run BEFORE pushing invoices.html. Run 103 only after
-- the supplier-mail-invoices function is deployed.
--
-- Only OUR bills (what suppliers charge us), never customer invoices.
-- Managers and accounts (Jackie, 095) see and file them; nobody else can.
--
-- supplier_invoices        one row per bill file. Bills arrive two ways:
--                          dropped on invoices.html, or picked up from the
--                          info@ and jackie@ mailboxes (supplier-mail-invoices,
--                          every 10 minutes). Claude reads each one
--                          (supplier, number, date, total) and it waits in
--                          "To check" until someone files it.
-- supplier_invoice_parts   where the bill went: one or more parts, each a
--                          job's cost (kit, scaffold, extras...) or an
--                          overhead. Parts must add up to the bill's total.
-- job_cost_lines           filing a part to a job adds a final-cost line
--                          (095) with the invoice marked in, linked back by
--                          supplier_invoice_id. It can replace a "Not in yet"
--                          line on the same cost.
-- invoice_mail_mailboxes   the mailboxes read for bills and how far back.
--
-- Amounts include VAT, like the quote costs (Greg 2026-12-04). No Xero for
-- now (Greg 2026-12-14). Nothing is deleted: a file that isn't a bill is
-- marked "Not a bill" and can be put back.

-- -- Bills --------------------------------------------------------------------
create table if not exists supplier_invoices (
  id               uuid primary key default gen_random_uuid(),
  content_hash     text not null unique,          -- SHA-256 of the file: the same file is only kept once
  storage_path     text not null,                 -- in the private 'invoices' bucket
  file_name        text not null check (length(file_name) <= 200),
  file_size_bytes  bigint,
  content_type     text,
  source           text not null check (source in ('upload', 'email')),
  mailbox          text,
  sender           text,
  subject          text,
  received_at      timestamptz,
  status           text not null default 'reading'
                     check (status in ('reading', 'to_check', 'filed', 'not_a_bill', 'duplicate', 'failed')),
  read_error       text,
  doc_kind         text check (doc_kind in ('invoice', 'credit note', 'receipt', 'other')),
  supplier         text check (length(supplier) <= 120),
  invoice_ref      text check (length(invoice_ref) <= 60),
  invoice_date     date,
  due_date         date,
  net_amount       numeric(12,2),
  vat_amount       numeric(12,2),
  gross_amount     numeric(12,2) check (gross_amount > -1000000 and gross_amount < 1000000),
  job_hint         text check (length(job_hint) <= 500),   -- site address, customer or order ref printed on the bill
  lines            jsonb,                                   -- what Claude read: [{description, amount}]
  notes            text check (length(notes) <= 1000),
  filed_at         timestamptz,
  filed_by         text,
  created_at       timestamptz not null default now(),
  created_by_email text
);
create index if not exists supplier_invoices_status_idx on supplier_invoices (status, created_at desc);
-- The same bill can't be filed twice (Greg 2026-12-14). A copy of the same
-- file is caught by content_hash; a different copy of the same bill (a scan,
-- a photo, a copy from the supplier's portal) is caught by supplier and
-- invoice number, compared after tidying: "UK Greentech Ltd" = "uk greentech",
-- "INV-00100" = "100". A credit note can share its invoice's number.
-- invoices.html does the same tidying (billNormSupplier / billNormRef).
create or replace function bill_norm_supplier(p text) returns text language sql immutable as $$
  select nullif(regexp_replace(
           regexp_replace(replace(lower(coalesce(p, '')), '&', ' and '), '\m(ltd|limited|plc|llp|the)\M', '', 'g'),
           '[^a-z0-9]', '', 'g'), '')
$$;
create or replace function bill_norm_ref(p text) returns text language sql immutable as $$
  select nullif(regexp_replace(
           regexp_replace(regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]', '', 'g'), '^(INVOICE|INV)(NO)?', ''),
           '^0+', ''), '')
$$;
create unique index if not exists supplier_invoices_one_filed on supplier_invoices
  (bill_norm_supplier(supplier), bill_norm_ref(invoice_ref), (doc_kind is not distinct from 'credit note'))
  where status = 'filed' and bill_norm_supplier(supplier) is not null and bill_norm_ref(invoice_ref) is not null;

alter table supplier_invoices enable row level security;
drop policy if exists "Costs read" on supplier_invoices;
create policy "Costs read" on supplier_invoices for select to authenticated using (can_do_costs());
-- A dropped file: the page adds the row, then the read-supplier-invoice
-- function reads it. Everything after that goes through the functions below.
drop policy if exists "Costs upload" on supplier_invoices;
create policy "Costs upload" on supplier_invoices for insert to authenticated
  with check (can_do_costs() and source = 'upload' and status = 'reading'
              and created_by_email = lower(auth.jwt() ->> 'email') and filed_at is null);

create table if not exists supplier_invoice_parts (
  id               uuid primary key default gen_random_uuid(),
  invoice_id       uuid not null references supplier_invoices(id),
  position         int not null default 0,
  kind             text not null check (kind in ('job', 'overhead')),
  prospect_id      uuid references prospects(id),
  quote_option_id  uuid references quote_options(id),
  cost_key         text,
  job_cost_line_id uuid references job_cost_lines(id),
  overhead         text check (length(overhead) <= 60),
  description      text check (length(description) <= 300),
  amount           numeric(12,2) not null check (amount > -1000000 and amount < 1000000),
  constraint supplier_invoice_parts_shape check (
    (kind = 'job' and prospect_id is not null and quote_option_id is not null and cost_key is not null)
    or (kind = 'overhead' and length(trim(coalesce(overhead, ''))) > 0))
);
create index if not exists supplier_invoice_parts_invoice_idx on supplier_invoice_parts (invoice_id);
create index if not exists supplier_invoice_parts_prospect_idx on supplier_invoice_parts (prospect_id);
alter table supplier_invoice_parts enable row level security;
drop policy if exists "Costs read" on supplier_invoice_parts;
create policy "Costs read" on supplier_invoice_parts for select to authenticated using (can_do_costs());

-- A final-cost line that came from a bill points back to it.
alter table job_cost_lines add column if not exists supplier_invoice_id uuid references supplier_invoices(id);
create index if not exists job_cost_lines_invoice_idx on job_cost_lines (supplier_invoice_id) where supplier_invoice_id is not null;

-- -- Files: private bucket, managers and accounts only ---------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('invoices', 'invoices', false, 15728640, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;
drop policy if exists "invoices costs read" on storage.objects;
create policy "invoices costs read" on storage.objects for select to authenticated
  using (bucket_id = 'invoices' and can_do_costs());
drop policy if exists "invoices costs upload" on storage.objects;
create policy "invoices costs upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'invoices' and can_do_costs());
-- No update or delete: a bill file is never changed or removed.

-- -- File a bill ----------------------------------------------------------------
-- p_parts: [{kind:'job', prospect_id, quote_option_id, cost_key, amount,
--            description, replace_line_id?} | {kind:'overhead', overhead,
--            amount, description}]
-- Filing again (Change) first takes the bill's earlier lines off its jobs.
-- A "Not in yet" line it replaced stays replaced.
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
                                  invoice_status, invoice_ref, supplier_invoice_id)
      values ((part ->> 'prospect_id')::uuid, (part ->> 'quote_option_id')::uuid, v_key, v_desc, left(trim(p_supplier), 120),
              round((part ->> 'amount')::numeric, 2), 'in', left(nullif(trim(p_ref), ''), 60), p_invoice)
      returning id into v_line;
      insert into supplier_invoice_parts (invoice_id, position, kind, prospect_id, quote_option_id, cost_key, job_cost_line_id, description, amount)
      values (p_invoice, n, 'job', (part ->> 'prospect_id')::uuid, (part ->> 'quote_option_id')::uuid, v_key, v_line, v_desc,
              round((part ->> 'amount')::numeric, 2));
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

-- Move a bill between To check, Not a bill and Duplicate, or take a filed
-- bill back off its jobs (to 'to_check').
create or replace function supplier_invoice_set_status(p_invoice uuid, p_status text, p_notes text default null)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare inv supplier_invoices;
begin
  if not can_do_costs() then raise exception 'Only a manager or accounts can do this'; end if;
  if p_status not in ('to_check', 'not_a_bill', 'duplicate') then raise exception 'Unknown status'; end if;
  select * into inv from supplier_invoices where id = p_invoice for update;
  if not found then raise exception 'That bill no longer exists'; end if;
  if inv.status = 'reading' then raise exception 'This bill is still being read. Try again in a minute'; end if;
  if inv.status = 'filed' then
    if p_status <> 'to_check' then raise exception 'Take it off its jobs first (Change, then Unfile)'; end if;
    update job_cost_lines set deleted_at = now() where supplier_invoice_id = p_invoice and deleted_at is null;
    delete from supplier_invoice_parts where invoice_id = p_invoice;
  end if;
  update supplier_invoices
     set status = p_status, filed_at = null, filed_by = null,
         notes = coalesce(left(nullif(trim(p_notes), ''), 1000), notes)
   where id = p_invoice;
end;
$$;
revoke all on function supplier_invoice_set_status(uuid, text, text) from public, anon;
grant execute on function supplier_invoice_set_status(uuid, text, text) to authenticated;

-- -- Mailboxes read for bills (supplier-mail-invoices, 103) ----------------------
create table if not exists invoice_mail_mailboxes (
  mailbox        text primary key,
  enabled        boolean not null default true,
  synced_through timestamptz not null,
  last_run_at    timestamptz,
  last_error     text
);
alter table invoice_mail_mailboxes enable row level security;
drop policy if exists "Costs read" on invoice_mail_mailboxes;
create policy "Costs read" on invoice_mail_mailboxes for select to authenticated using (can_do_costs());
-- Greg 2026-12-14: info@ and jackie@. Bills from 1 November 2026 on.
insert into invoice_mail_mailboxes (mailbox, synced_through) values
  ('info@turbineenergyuk.co.uk', '2026-11-01T00:00:00Z'),
  ('jackie@turbineenergyuk.co.uk', '2026-11-01T00:00:00Z')
on conflict (mailbox) do nothing;

-- Check: the new tables, the bucket and the two mailboxes
select (select count(*) from information_schema.tables where table_name in ('supplier_invoices', 'supplier_invoice_parts', 'invoice_mail_mailboxes')) as new_tables,
       (select count(*) from storage.buckets where id = 'invoices') as invoices_bucket,
       (select string_agg(mailbox, ', ') from invoice_mail_mailboxes) as mailboxes,
       (select count(*) from information_schema.columns where table_name = 'job_cost_lines' and column_name = 'supplier_invoice_id') as link_column;
