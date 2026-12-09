-- 101: solar MCS handover forms filled in the CRM (Greg 2026-12-09).
--
-- Every solar handover pack must include two Easy MCS forms, filled in:
--   F43A  PV System Verification Certificate ("Solar PV Handover Document")
--   F44A  Solar PV Inspection and Commissioning Checklist
-- Managers fill them in on the lead's Handover section; the CRM makes the
-- PDFs (signed with Tim's saved signature, Settings > Certificates) and
-- files them on the lead (Handover / Commissioning), so they go into the
-- pack. "Build handover pack" stays off on solar jobs until both are signed.
--
-- pv_forms             the answers (json, drafts allowed)
-- pv_signed_at / _by   when the PDFs were made; the forms lock until a
--                      manager presses Reopen
-- pv_cert_doc_id,
-- pv_checklist_doc_id  the lead_documents rows of the two PDFs

alter table handovers add column if not exists pv_forms jsonb;
alter table handovers add column if not exists pv_signed_at timestamptz;
alter table handovers add column if not exists pv_signed_by text;
alter table handovers add column if not exists pv_cert_doc_id uuid;
alter table handovers add column if not exists pv_checklist_doc_id uuid;

-- Only managers fill in or sign the forms (Greg: managers in the office).
create or replace function guard_handover_pv_forms()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if is_manager() then return new; end if;
  if tg_op = 'INSERT' then
    if new.pv_forms is not null or new.pv_signed_at is not null
       or new.pv_cert_doc_id is not null or new.pv_checklist_doc_id is not null then
      raise exception 'Only managers can fill in the solar handover forms';
    end if;
  elsif new.pv_forms is distinct from old.pv_forms
     or new.pv_signed_at is distinct from old.pv_signed_at
     or new.pv_signed_by is distinct from old.pv_signed_by
     or new.pv_cert_doc_id is distinct from old.pv_cert_doc_id
     or new.pv_checklist_doc_id is distinct from old.pv_checklist_doc_id then
    raise exception 'Only managers can fill in the solar handover forms';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_handover_pv_forms on handovers;
create trigger trg_guard_handover_pv_forms
  before insert or update on handovers
  for each row execute function guard_handover_pv_forms();

-- Check: five new columns
select column_name, data_type from information_schema.columns
 where table_name = 'handovers' and column_name like 'pv\_%' order by column_name;
