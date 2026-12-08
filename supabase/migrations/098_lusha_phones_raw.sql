-- 098: keep Lusha's phone list exactly as Lusha sent it (Greg 2026-12-08).
--
-- The first real lookup came back flagged do-not-call, but Lusha's own app
-- showed no do-not-call label on either number. From now on the
-- contact-enrichment function only treats a number as do-not-call when
-- Lusha's doNotCall field is a real true, and saves every phone Lusha
-- returned (number, type, doNotCall as sent) here so any flag can be checked.

alter table contact_enrichment_log add column if not exists lusha_phones jsonb;

-- Check: the column exists
select column_name, data_type from information_schema.columns
where table_name = 'contact_enrichment_log' and column_name = 'lusha_phones';
