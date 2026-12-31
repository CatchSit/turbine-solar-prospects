-- 113: files on a lead show up live (Greg, 2026-12-31). An installer's photos
-- appear on the open Documents tab without a refresh. Safe to run twice.
-- Adds the table to live updates only: who can read a file is unchanged
-- (the table's own read rule still decides what each person is sent).
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'lead_documents') then
    alter publication supabase_realtime add table public.lead_documents;
  end if;
end $$;

-- Check: one row, lead_documents.
select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'lead_documents';
