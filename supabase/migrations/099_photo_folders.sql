-- 099: photo folders on the lead page (Greg 2026-12-08).
--
-- Jobs collect 20+ photos (e.g. Ho Yuk Kwan) and they all sat under one
-- "Installation photos" heading. Photos now go in folders, shown as a grid:
--   Survey:  survey_roof, survey_electrical, survey_other
--   Install: install_roof, install_electrical, install_other
-- 'survey' stays for survey paperwork; 'install_photos' stays allowed so
-- nothing breaks, but existing rows move to the new folders below.
-- Also an optional caption per file (e.g. "Isolator by meter").

alter table lead_documents drop constraint if exists lead_documents_category_check;
alter table lead_documents add constraint lead_documents_category_check check (
  category is null or category in (
    'survey', 'bills', 'design', 'contract', 'dno', 'building_control',
    'eic', 'commissioning', 'mcs_certificate', 'handover', 'hies', 'invoices',
    'manuals', 'warranties', 'install_photos', 'supplier_quote', 'other',
    'survey_roof', 'survey_electrical', 'survey_other',
    'install_roof', 'install_electrical', 'install_other'
  )
);

alter table lead_documents add column if not exists caption text;

-- Existing install photos go to Install: Other (sort them into Roof /
-- Electrical from the lead page). Photos filed under the survey go to
-- Survey: Other; survey PDFs and other paperwork stay as they are.
update lead_documents set category = 'install_other'
 where category = 'install_photos';
update lead_documents set category = 'survey_other'
 where category = 'survey'
   and file_name ~* '\.(jpe?g|jfif|png|gif|webp|heic|heif|mov|mp4)$';

-- Check: the new rule, and how many files sit in each photo folder now
select pg_get_constraintdef(oid) as category_rule from pg_constraint where conname = 'lead_documents_category_check';
select category, count(*) from lead_documents
 where deleted_at is null and category in ('survey', 'install_photos', 'survey_other', 'install_other')
 group by category order by category;
