-- 110: the accounts list and the final costs tables can only be read by
-- Turbine staff (Greg, 2026-12-24).
--
-- Migration 095 let any signed-in account read these four. Installers will
-- get logins of their own (own email, not a Turbine address), so the rule is
-- now the same Turbine address check as every other table. Managers, accounts
-- and reps see exactly what they saw before. Safe to run twice.

do $$
declare t text;
begin
  foreach t in array array['accounts_users', 'job_costs', 'job_cost_quotes', 'job_cost_lines'] loop
    execute format('drop policy if exists "Turbine Energy read" on %I', t);
    execute format('create policy "Turbine Energy read" on %I for select to authenticated
      using (lower(coalesce(auth.jwt() ->> ''email'', '''')) like ''%%@turbineenergyuk.co.uk'')', t);
  end loop;
end $$;

-- Check: four rows, each showing the Turbine address and none saying "true".
select tablename, qual from pg_policies
 where policyname = 'Turbine Energy read'
   and tablename in ('accounts_users', 'job_costs', 'job_cost_quotes', 'job_cost_lines')
 order by tablename;
