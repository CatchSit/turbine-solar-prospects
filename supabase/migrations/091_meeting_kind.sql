-- 091: Is a booked meeting a phone call or a site visit? (Greg, 2026-11-30)
--
-- Picked when logging "Meeting booked" in the CRM. Shown on the calendar
-- ("Call" / "Site visit") and on the lead's activity, and it starts the
-- "Send confirmation email" window on the right option.
--
-- Meetings logged before this stay blank and still show as "Meeting".
-- New rows default to 'call', so Pockla bookings (always phone calls,
-- logged by the pockla-mail function) come in as calls with no code change.

alter table prospect_contacts add column if not exists meeting_kind text;
alter table prospect_contacts drop constraint if exists prospect_contacts_meeting_kind_check;
alter table prospect_contacts add constraint prospect_contacts_meeting_kind_check
  check (meeting_kind is null or meeting_kind in ('call', 'visit'));
-- Set after adding the column, so the existing rows stay blank.
alter table prospect_contacts alter column meeting_kind set default 'call';

-- Pockla bookings so far were all phone calls.
update prospect_contacts set meeting_kind = 'call'
 where outcome = 'Meeting Booked' and employee = 'Pockla (automatic)' and meeting_kind is null;

-- Check: Meeting Booked rows by kind
select meeting_kind, count(*) from prospect_contacts where outcome = 'Meeting Booked' group by meeting_kind;
