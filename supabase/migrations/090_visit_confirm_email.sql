-- 090: "Send confirmation email" on a Meeting Booked entry (Greg, 2026-11-30).
--
-- Managers can email the customer a confirmation of a call or a home visit
-- logged by hand (e.g. Crystal Data leads, which come in by phone). Sent by
-- the meeting-confirm Edge Function from info@ via Brevo, and logged in
-- email_log against the Meeting Booked entry: 'meeting_confirm' for a call
-- (the same type the Pockla confirmations use), 'visit_confirm' for a visit.
-- This only allows the new type.

alter table email_log drop constraint if exists email_log_email_type_check;
alter table email_log add constraint email_log_email_type_check check (email_type in
  ('dno_submitted', 'dno_keep_in_touch', 'dno_approved', 'welcome', 'install_confirm', 'handover', 'meeting_confirm', 'visit_confirm'));

-- Check: should mention visit_confirm
select pg_get_constraintdef(oid) from pg_constraint where conname = 'email_log_email_type_check';
