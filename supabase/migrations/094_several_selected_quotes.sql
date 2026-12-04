-- 094: a lead can have more than one selected quote option (Greg, 2026-12-04).
--
-- Some customers go ahead with two jobs on one lead (for example an ASHP and
-- solar). Until now "Mark as selected" unselected every other option. Now:
--   * select_quote_option(id) adds that option to the selected ones and
--     leaves the others alone;
--   * unselect_quote_option(id) is new: takes one option off.
-- Same permission as before: a manager or the lead's assigned rep.
--
-- Commission stays one line per job (lead), so claims, approval and the
-- My commission page work as before. commission_job_state now adds up the
-- commission of every selected option. Its person is the one named on the
-- selected options; if two selected options name different people it says
-- 'mixed_person' and the job can't be claimed until a manager sorts it out.
-- Its quote_option_id is the option already on a live claim if there is
-- one, otherwise the first selected option, so adding a second selected
-- option doesn't make an existing claim look like a different quote.
-- Everything else from 089 is unchanged. Leads with one selected option
-- behave exactly as before.

create or replace function select_quote_option(p_option_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prospect_id uuid;
begin
  if lower(auth.jwt() ->> 'email') not like '%@turbineenergyuk.co.uk' then
    raise exception 'Forbidden';
  end if;
  select prospect_id into v_prospect_id from quote_options where id = p_option_id;
  if v_prospect_id is null then
    raise exception 'Quote option not found';
  end if;
  if not can_edit_lead(v_prospect_id) then
    raise exception 'Only a manager or the assigned rep can change this lead';
  end if;
  update quote_options set is_selected = true where id = p_option_id;
end;
$$;

create or replace function unselect_quote_option(p_option_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prospect_id uuid;
begin
  if lower(auth.jwt() ->> 'email') not like '%@turbineenergyuk.co.uk' then
    raise exception 'Forbidden';
  end if;
  select prospect_id into v_prospect_id from quote_options where id = p_option_id;
  if v_prospect_id is null then
    raise exception 'Quote option not found';
  end if;
  if not can_edit_lead(v_prospect_id) then
    raise exception 'Only a manager or the assigned rep can change this lead';
  end if;
  update quote_options set is_selected = false where id = p_option_id;
end;
$$;
revoke all on function unselect_quote_option(uuid) from public, anon;
grant execute on function unselect_quote_option(uuid) to authenticated;

create or replace function commission_job_state(p_prospect uuid)
returns table (quote_option_id uuid, person text, amount numeric, paid_at timestamptz, paid_by text, reason text)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_option uuid; v_person text; v_amount numeric; v_paid timestamptz; v_by text;
  v_lost timestamptz; v_deleted boolean; v_undone timestamptz; v_people int;
begin
  -- 094: every selected option counts. The option reported is the one on a
  -- live claim if any, else the first selected one.
  select o.id into v_option
    from quote_options o
   where o.prospect_id = p_prospect and o.is_selected and o.deleted_at is null
   order by (o.id = (select l.quote_option_id from commission_claim_lines l
                      where l.prospect_id = p_prospect and l.live limit 1)) desc nulls last,
            o.position nulls last, o.created_at, o.id
   limit 1;
  select sum(o.commission_cost), count(distinct lower(trim(q.assigned_to_email))), min(lower(trim(q.assigned_to_email)))
    into v_amount, v_people, v_person
    from quote_options o left join quote_option_commission q on q.quote_option_id = o.id
   where o.prospect_id = p_prospect and o.is_selected and o.deleted_at is null;

  select c.contacted_at, coalesce(nullif(c.employee_email, ''), c.employee)
    into v_paid, v_by
    from prospect_contacts c
   where c.prospect_id = p_prospect and c.outcome = 'Job Closed' and c.deleted_at is null and c.contacted_at <= now()
   order by c.contacted_at desc limit 1;
  select max(c.contacted_at) into v_lost from prospect_contacts c
   where c.prospect_id = p_prospect and commission_is_lost(c.outcome) and c.deleted_at is null;
  -- 089: an earlier won/install stage logged after "Paid, job closed" undoes it.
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

-- Check: leads with more than one selected option (none until someone selects a second)
select prospect_id, count(*) from quote_options
 where is_selected and deleted_at is null group by prospect_id having count(*) > 1;
