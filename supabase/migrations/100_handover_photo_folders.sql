-- 100: handover pack photos by folder (Greg 2026-12-08).
--
-- The pack listed every photo by file name (36+ "WhatsApp Image..." rows).
-- Photos now go in by folder: one tick per Install folder, plus single
-- photos can still be left out inside a ticked folder (pack_excluded, 079).
--
-- photo_folders_included: the Install photo folders ticked for the pack.
-- NULL = never changed = the default, Roof and Electrical in, Other out.

alter table handovers add column if not exists photo_folders_included text[];

-- Check
select column_name, data_type from information_schema.columns
 where table_name = 'handovers' and column_name = 'photo_folders_included';
