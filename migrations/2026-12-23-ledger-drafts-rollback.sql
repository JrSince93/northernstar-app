-- 2026-12-23-ledger-drafts-rollback.sql
--
-- Undoes 2026-12-23-ledger-drafts.sql exactly, leaving the schema as it was
-- before it ran. Safe to run more than once, and safe if the migration never
-- ran (every step is "if exists").
--
-- What it removes, and what that costs:
--   - every pay_run_drafts row, pending or not. A pending draft is lost:
--     Ledger would hand the file in again. Pay runs already created by
--     approving a draft are real pay runs and are NOT touched; their
--     day_breakdown keeps "via: ledger, draft_id" as plain text.
--   - participants.fortnight_wage_limit, Lita's 6,500 included.
--   - the 'ledger' staff row(s). Ledger's Auth user stays in auth.users:
--     delete it in the Supabase dashboard (Authentication) if wanted.
--   - 'ledger' from staff_role_check, back to the four roles it allowed.
--   - the _migrations_applied row for the migration.
--
-- Push an index.html without the draft code first, or together: the app
-- degrades to "no drafts, no limit" without the table and column, and
-- ledger.js answers 503 without the table.
-- Paste into the SQL editor.

begin;

-- What is about to go, printed before it goes.
do $$
declare n_pending int := 0; n_approved int := 0; n_other int := 0; n_ledger int; n_limit int := 0;
begin
  if to_regclass('public.pay_run_drafts') is not null then
    select count(*) filter (where status = 'pending'),
           count(*) filter (where status = 'approved'),
           count(*) filter (where status not in ('pending','approved'))
      into n_pending, n_approved, n_other from public.pay_run_drafts;
  end if;
  select count(*) into n_ledger from public.staff where role = 'ledger';
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'participants' and column_name = 'fortnight_wage_limit') then
    execute 'select count(*) from public.participants where fortnight_wage_limit is not null' into n_limit;
  end if;
  raise notice 'removing: % pending, % approved, % rejected/superseded drafts; % ledger staff row(s); % participant wage limit(s)',
    n_pending, n_approved, n_other, n_ledger, n_limit;
end $$;

-- A 'ledger' row would fail the restored constraint, so it goes first.
delete from public.staff where role = 'ledger';

drop table if exists public.pay_run_drafts;   -- its indexes, policies and grants go with it

alter table public.participants drop column if exists fortnight_wage_limit;

alter table public.staff drop constraint if exists staff_role_check;
alter table public.staff add constraint staff_role_check
  check (role = any (array['admin','office_manager','accountant','ryan']));

delete from public._migrations_applied where filename = '2026-12-23-ledger-drafts.sql';

commit;

-- VERIFY (each should return true)
-- select to_regclass('public.pay_run_drafts') is null;
-- select not exists (select 1 from information_schema.columns where table_schema='public' and table_name='participants' and column_name='fortnight_wage_limit');
-- select pg_get_constraintdef(oid) = 'CHECK ((role = ANY (ARRAY[''admin''::text, ''office_manager''::text, ''accountant''::text, ''ryan''::text])))' from pg_constraint where conname='staff_role_check';
-- select not exists (select 1 from public.staff where role='ledger');
-- select not exists (select 1 from public._migrations_applied where filename='2026-12-23-ledger-drafts.sql');
