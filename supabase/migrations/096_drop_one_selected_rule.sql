-- 096: let a lead have more than one selected quote option (Greg, 2026-12-04).
--
-- Finishes 094. Migrations 034/037 added a unique index allowing only one
-- selected option per lead; 094 changed the select function but missed it,
-- so selecting a second option failed with "duplicate key value violates
-- unique constraint quote_options_one_selected_per_prospect". Dropping it
-- changes no data.

drop index if exists quote_options_one_selected_per_prospect;

-- Check: should return no rows (the index is gone)
select indexname from pg_indexes where indexname = 'quote_options_one_selected_per_prospect';
