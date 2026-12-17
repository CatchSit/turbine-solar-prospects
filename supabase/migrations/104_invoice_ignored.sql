-- "Ignore" for bills (Greg 2026-12-17): a real bill that isn't one of ours
-- to file (personal, already dealt with, not for Turbine's books). It goes to
-- its own Ignored tab, stays out of Filed (supplier then month) and never
-- counts as a possible duplicate. It can be put back in To check.

alter table supplier_invoices drop constraint if exists supplier_invoices_status_check;
alter table supplier_invoices add constraint supplier_invoices_status_check
  check (status in ('reading', 'to_check', 'filed', 'not_a_bill', 'duplicate', 'ignored', 'failed'));

create or replace function supplier_invoice_set_status(p_invoice uuid, p_status text, p_notes text default null)
returns void language plpgsql volatile security definer set search_path = public
as $$
declare inv supplier_invoices;
begin
  if not can_do_costs() then raise exception 'Only a manager or accounts can do this'; end if;
  if p_status not in ('to_check', 'not_a_bill', 'duplicate', 'ignored') then raise exception 'Unknown status'; end if;
  select * into inv from supplier_invoices where id = p_invoice for update;
  if not found then raise exception 'That bill no longer exists'; end if;
  if inv.status = 'reading' then raise exception 'This bill is still being read. Try again in a minute'; end if;
  if inv.status = 'filed' then
    if p_status <> 'to_check' then raise exception 'Take it off its jobs first (Unfile)'; end if;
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

select conname, pg_get_constraintdef(oid) from pg_constraint where conname = 'supplier_invoices_status_check';
