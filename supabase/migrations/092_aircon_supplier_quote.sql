-- 092: Air con as its own job type, and "Supplier quote" as a document
-- type on a quote option (Greg, 2026-12-04).
--
-- 1. prospects.product can now be 'ac' (air conditioning) as well as
--    'solar' and 'ashp'. Battery-only jobs stay under 'solar'.
-- 2. lead_documents.category can now be 'supplier_quote': a supplier's
--    quote to us, attached to a quote option. It is internal: the CRM
--    never puts it in the customer's handover pack.
--
-- Nothing existing changes: every current lead and document keeps its
-- value. "Meeting cancelled" (also 2026-12-04) needs no database change:
-- prospect_contacts.outcome has no fixed list.

alter table prospects drop constraint if exists prospects_product_check;
alter table prospects add constraint prospects_product_check
  check (product in ('solar', 'ashp', 'ac'));

alter table lead_documents drop constraint if exists lead_documents_category_check;
alter table lead_documents add constraint lead_documents_category_check check (
  category is null or category in (
    'survey', 'bills', 'design', 'contract', 'dno', 'building_control',
    'eic', 'commissioning', 'mcs_certificate', 'handover', 'hies', 'invoices',
    'manuals', 'warranties', 'install_photos', 'supplier_quote', 'other'
  )
);

-- Check: both constraints in place
select conname, pg_get_constraintdef(oid) from pg_constraint
 where conname in ('prospects_product_check', 'lead_documents_category_check');
