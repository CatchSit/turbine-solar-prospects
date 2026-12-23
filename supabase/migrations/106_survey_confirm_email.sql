-- 106: survey confirmation email (Greg, 2026-12-23).
--
-- A manager, or the person the lead is assigned to, presses "Send
-- confirmation email" on the newest Survey booked entry, checks the email and
-- sends it (survey-confirm Edge Function, from info@ via Brevo). Once per
-- booking, never automatic. Logged in email_log as 'survey_confirm'. This
-- only allows the new type.

alter table email_log drop constraint if exists email_log_email_type_check;
alter table email_log add constraint email_log_email_type_check check (email_type in
  ('dno_submitted', 'dno_keep_in_touch', 'dno_approved', 'welcome', 'install_confirm', 'handover', 'meeting_confirm', 'visit_confirm', 'review_request', 'survey_confirm'));

-- Check: should mention survey_confirm
select pg_get_constraintdef(oid) from pg_constraint where conname = 'email_log_email_type_check';
