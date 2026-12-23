-- 2026-12-23-ledger-drafts.sql
--
-- WHY
-- The Hermes agent "Ledger" hands in the fortnight's Connecteam timesheet file.
-- It becomes a DRAFT the operator reviews in the app; only the operator's
-- Approve creates pay runs, through the app's existing import path. Ledger
-- never creates pay runs and never touches Wise.
--
-- What this adds:
--   1. staff role 'ledger'. Ledger has NO table policy anywhere, so it can read
--      and write nothing directly. Its only door is netlify/functions/ledger.js,
--      which checks the caller's role server-side and works with the service
--      role, reading only the columns pricing needs (never bank, TFN, super
--      fund or payslips) and replying with hours, issues and one Lita total.
--   2. public.pay_run_drafts: one row per handed-in file. Deliberately NOT in
--      pay_runs: every pay_runs reader (the Wise matcher, the payment file,
--      Accountant page, tax export, duplicate check) would treat a draft as a
--      real run. Admin only. The service role inserts; the admin may change
--      only the review columns (column grants), so the rows Ledger sent and
--      the preview it got can't be edited after the fact.
--   3. participants.fortnight_wage_limit: a fortnightly gross-wage limit per
--      participant, warning only. Lita's is 6,500 (operator, 2026-12-23):
--      gross wages on every shift matched to her, super excluded, travel
--      included. saveParticipant writes an explicit field list, so the app
--      never overwrites this column.
--
-- Run this BEFORE pushing the matching index.html and ledger.js: the app reads
-- pay_run_drafts and the limit, and degrades to "no drafts, no limit" without
-- them, but ledger.js needs the table.
-- Not offered to the MCP: it declines DDL with revoke/drop. Paste into the SQL
-- editor.

begin;

-- 1. Role
alter table public.staff drop constraint staff_role_check;
alter table public.staff add constraint staff_role_check
  check (role = any (array['admin','office_manager','accountant','ryan','ledger']));

-- 2. Drafts
create table if not exists public.pay_run_drafts (
  id              uuid primary key default gen_random_uuid(),
  period_start    date not null,
  period_end      date not null,
  file_name       text not null,
  file_sha256     text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),  -- sha256 of [file name, rows], computed by ledger.js
  source          text not null default 'ledger',
  rows            jsonb not null,                    -- the sheet, exactly as sheet_to_json gives it
  preview         jsonb not null default '{}'::jsonb, -- what ledger.js worked out (admin only)
  issues          jsonb not null default '[]'::jsonb,
  blocking_count  integer not null default 0,
  alerts          jsonb not null default '[]'::jsonb,
  status          text not null default 'pending'
                  check (status in ('pending','approved','rejected','superseded')),
  submitted_by    uuid references auth.users(id),
  submitted_at    timestamptz not null default now(),
  reviewed_by     uuid references auth.users(id),
  reviewed_at     timestamptz,
  pay_run_ids     uuid[],
  review_note     text,
  check (period_end >= period_start),
  check (jsonb_typeof(rows) = 'array'),
  -- Approved and rejected drafts say who decided and when.
  check (status not in ('approved','rejected') or (reviewed_by is not null and reviewed_at is not null))
);

-- One pending draft per fortnight: a newer file supersedes the older one.
create unique index if not exists pay_run_drafts_one_pending_per_period
  on public.pay_run_drafts (period_start, period_end) where status = 'pending';
-- The same file can't be handed in twice unless the first was rejected or superseded.
create unique index if not exists pay_run_drafts_file_once
  on public.pay_run_drafts (file_sha256) where status in ('pending','approved');

alter table public.pay_run_drafts enable row level security;

revoke all on public.pay_run_drafts from anon, authenticated;
grant select, insert, update on public.pay_run_drafts to service_role;  -- ledger.js; explicit, not left to default privileges
grant select on public.pay_run_drafts to authenticated;
grant update (status, reviewed_by, reviewed_at, pay_run_ids, review_note) on public.pay_run_drafts to authenticated;

create policy "pay_run_drafts admin select" on public.pay_run_drafts
  for select to authenticated
  using (public.current_staff_role() = 'admin');

-- The admin may move a pending draft to approved or rejected, as itself.
create policy "pay_run_drafts admin review" on public.pay_run_drafts
  for update to authenticated
  using (public.current_staff_role() = 'admin' and status = 'pending')
  with check (public.current_staff_role() = 'admin'
              and status in ('approved','rejected')
              and reviewed_by = auth.uid());

-- 3. Participant wage limit
alter table public.participants
  add column if not exists fortnight_wage_limit numeric(10,2)
  check (fortnight_wage_limit is null or fortnight_wage_limit > 0);
comment on column public.participants.fortnight_wage_limit is
  'Fortnightly gross-wage limit across all workers on shifts matched to this participant: super excluded, travel included. Warning only, never blocks a pay run. Shown in the timesheet import review and in Ledger replies.';

do $$
declare n int;
begin
  update public.participants set fortnight_wage_limit = 6500
   where id = '9cc220cd-113c-44a7-b401-e04506155ff6' and name ilike '%lita%' and fortnight_wage_limit is null;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'expected to set Lita''s limit on exactly 1 row, got %', n; end if;
end $$;

insert into public._migrations_applied (filename, applied_by, notes)
values ('2026-12-23-ledger-drafts.sql', 'Moby (SQL editor)',
        'staff role ledger; pay_run_drafts (admin select + review-column update only); participants.fortnight_wage_limit, Lita 6500.')
on conflict (filename) do nothing;

commit;

-- VERIFY (each should return true / the stated value)
-- select pg_get_constraintdef(oid) like '%ledger%' from pg_constraint where conname='staff_role_check';
-- select relrowsecurity from pg_class where oid='public.pay_run_drafts'::regclass;
-- select count(*) = 2 from pg_policies where tablename='pay_run_drafts';
-- select has_table_privilege('anon','public.pay_run_drafts','select') = false;
-- select has_table_privilege('authenticated','public.pay_run_drafts','insert') = false;
-- select has_column_privilege('authenticated','public.pay_run_drafts','rows','update') = false;
-- select has_column_privilege('authenticated','public.pay_run_drafts','status','update') = true;
-- select fortnight_wage_limit = 6500 from public.participants where id='9cc220cd-113c-44a7-b401-e04506155ff6';
-- select filename from public._migrations_applied where filename='2026-12-23-ledger-drafts.sql';

-- ROLLBACK
-- migrations/2026-12-23-ledger-drafts-rollback.sql (tested: leaves the schema exactly as before).
