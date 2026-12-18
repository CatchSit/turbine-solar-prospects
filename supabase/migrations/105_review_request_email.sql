-- 105: "Ask for a review" (Greg, 2026-12-18).
--
-- A manager presses the button on a "Paid, job closed" entry, checks the
-- email and sends it (review-request Edge Function, from info@ via Brevo).
-- One email with both the Google and the Trustpilot review links, once per
-- lead, never automatic, new jobs only. Logged in email_log as
-- 'review_request'. This only allows the new type.

alter table email_log drop constraint if exists email_log_email_type_check;
alter table email_log add constraint email_log_email_type_check check (email_type in
  ('dno_submitted', 'dno_keep_in_touch', 'dno_approved', 'welcome', 'install_confirm', 'handover', 'meeting_confirm', 'visit_confirm', 'review_request'));

-- Check: should mention review_request
select pg_get_constraintdef(oid) from pg_constraint where conname = 'email_log_email_type_check';
