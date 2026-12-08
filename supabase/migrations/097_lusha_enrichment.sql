-- 097: Lusha contact lookups on the map's "Find more info" (Greg 2026-12-08).
--
-- Adds Lusha as a third provider next to Apollo/Hunter (028). The
-- contact-enrichment Edge Function calls Lusha's v3 API with the
-- LUSHA_API_KEY secret. Lusha charges credits (about 1 per email, 5 per
-- phone), so usage is counted in credits under api_usage 'lusha_credits'.
--
-- Two settings, managers can change them (app_settings, 060):
--   lusha_enabled          'true' / 'false'  (off switch for the button)
--   lusha_monthly_credits  our own monthly cap, 40 = Lusha's free plan.
--                          Raise it (e.g. 600 for Pro) when a plan is bought.

alter table contact_enrichment_log drop constraint if exists contact_enrichment_log_provider_check;
alter table contact_enrichment_log add constraint contact_enrichment_log_provider_check
  check (provider in ('apollo', 'hunter', 'lusha'));

alter table contact_enrichment_log add column if not exists found_job_title text;
alter table contact_enrichment_log add column if not exists found_phone_type text;      -- mobile / direct / work / unknown
alter table contact_enrichment_log add column if not exists phone_do_not_call boolean;  -- Lusha's doNotCall flag on the phone
alter table contact_enrichment_log add column if not exists credits_charged integer;

insert into app_settings (key, value) values
  ('lusha_enabled', 'true'),
  ('lusha_monthly_credits', '40')
on conflict (key) do nothing;

-- Check: provider rule includes lusha, and the two settings exist
select pg_get_constraintdef(oid) as provider_rule from pg_constraint where conname = 'contact_enrichment_log_provider_check';
select key, value from app_settings where key like 'lusha_%' order by key;
