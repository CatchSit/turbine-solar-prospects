-- 109: read Tim's .com mailbox as well as the .co.uk one (Greg, 2026-12-23).
-- They are two separate mailboxes, and Tim's customer email is in the .com one.
-- The .com is in a separate Microsoft 365 account, so it has its own app.
-- Safe to run twice. Run it LAST: after docs/it-setup-tim-com-mailbox.md, the
-- three MS_COM_ secrets and the mail-sync deploy. Until then the CRM can't
-- open the mailbox, which shows as last_error on this row.
-- Reading starts from the first run; older email isn't pulled in.
insert into mail_sync_mailboxes (mailbox) values ('tim@turbineenergyuk.com')
on conflict (mailbox) do nothing;

-- Check: both of Tim's are listed. Ten minutes later, last_error should be empty.
select mailbox, enabled, last_run_at, last_error from mail_sync_mailboxes order by mailbox;
