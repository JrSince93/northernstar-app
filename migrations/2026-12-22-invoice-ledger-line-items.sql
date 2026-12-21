-- Add invoice_ledger.line_items: the invoice's own rows, so the payment of a
-- combined Core-CP/ASC + Employment invoice can be split across budget lines
-- on the Reports tab.
--
-- WHY: the ledger stored only a total and one budget_line_id, so the whole of
-- INV-CF-20261206 ($2,950.46) counted against CORE-CP/ASC although $335.48 of
-- it was Employment (0102).
--
-- SHAPE: jsonb array, one object per invoice row (section headers excluded)
--   { date, date_to?, code, hours, rate, amount, budget_line_id }
--   date     YYYY-MM-DD; date_to only when the row covers a range
--   hours    the Hrs/Qty column (km for travel, shifts for sleepovers)
-- null = not recorded (entries made before this, or typed by hand): the
-- receipt stays whole on one line, exactly as before.
--
-- Written by _saveInvoiceLedgerEntry from the generated invoice. Read by
-- attributeReceiptsToLines (Reports tab) only.
--
-- RLS: unchanged. invoice_ledger's existing row policies cover the column.
-- Must run BEFORE the matching index.html is pushed: that code refuses to save
-- a ledger entry whose line items can't be stored.

begin;

alter table public.invoice_ledger
  add column if not exists line_items jsonb;

comment on column public.invoice_ledger.line_items is
  'Invoice rows: jsonb array of {date, date_to?, code, hours, rate, amount, budget_line_id}. Used by the Reports tab to split a combined invoice''s payment across budget lines. null = not recorded, receipt stays whole.';

insert into public._migrations_applied (filename, applied_by, notes)
values ('2026-12-22-invoice-ledger-line-items.sql', 'Claude Code via Supabase MCP, operator-authorised',
        'invoice_ledger.line_items jsonb added (nullable, no default)')
on conflict (filename) do nothing;

commit;

-- VERIFY
-- select column_name, data_type, is_nullable, column_default from information_schema.columns
--  where table_schema='public' and table_name='invoice_ledger' and column_name='line_items';
--   -> line_items | jsonb | YES | null
--
-- ROLLBACK
-- alter table public.invoice_ledger drop column if exists line_items;
-- delete from public._migrations_applied where filename='2026-12-22-invoice-ledger-line-items.sql';
