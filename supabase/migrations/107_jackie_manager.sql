-- Jackie becomes a manager (Greg, 2026-12-23: the managers are Greg, Tim,
-- Vicky and Jackie). Safe to run twice.
--
-- Gives her everything the others have: every lead and its emails, all
-- commission, deleting and restoring, Settings, and all of Manager Home.
-- Her accounts access (095) stays as it is. The page-side list is
-- ADMIN_EMAILS in shared/manager-config.js: run this BEFORE that goes live,
-- or her menu shows pages the database still refuses.
insert into managers (email, name) values ('jackie@turbineenergyuk.co.uk', 'Jackie')
on conflict (email) do nothing;

-- Check: four rows.
select email, name from managers order by email;
