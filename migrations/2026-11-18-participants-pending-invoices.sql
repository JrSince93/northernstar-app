-- Add participants.pending_invoices: every generated invoice not yet in the
-- invoice ledger, instead of the single pending_invoice slot.
--
-- RUN 2026-11-18 by Claude Code via Supabase MCP (apply_migration, begin/commit
-- stripped), operator-authorised. Its ledger row says so; the 'operator'
-- attribution below is only what a manual SQL-editor run would record.
--
-- WHY: pending_invoice held only the newest generated invoice, so generating
-- Core Flex after SIL overwrote the SIL entry and a later SIL upload had
-- nothing to pre-fill the ledger confirm modal from.
--
-- SHAPE: jsonb array of the same objects pending_invoice already holds
--   { invoice_ref, amount, period_start, period_end, generated_at,
--     participant_name, budget_line_id, rate_card }
-- keyed by invoice_ref (re-generating a ref replaces its entry). null = none.
--
-- BACK-COMPAT: the app still writes pending_invoice (= the newest entry) and
-- still reads it, merging it into the list. Before this column exists the
-- app's writeTolerant drops pending_invoices from the write and behaves as it
-- did before (newest only persisted). Schema only: nothing to backfill, every
-- participant's pending_invoice is null today (checked 2026-11-18).
--
-- RLS: unchanged. participants' existing row policies cover the new column.

begin;

alter table public.participants
  add column if not exists pending_invoices jsonb;

comment on column public.participants.pending_invoices is
  'Generated invoices not yet in invoice_ledger: jsonb array keyed by invoice_ref. Written by addPendingInvoice/removePendingInvoice in index.html. Legacy pending_invoice mirrors the newest entry.';

insert into public._migrations_applied (filename, applied_by, notes)
values ('2026-11-18-participants-pending-invoices.sql', 'operator',
        'participants.pending_invoices jsonb added (nullable, no default)')
on conflict (filename) do nothing;

commit;

-- VERIFY
-- select column_name, data_type, is_nullable from information_schema.columns
--  where table_schema='public' and table_name='participants' and column_name='pending_invoices';
--   -> pending_invoices | jsonb | YES
--
-- ROLLBACK
-- alter table public.participants drop column if exists pending_invoices;
-- delete from public._migrations_applied where filename='2026-11-18-participants-pending-invoices.sql';
