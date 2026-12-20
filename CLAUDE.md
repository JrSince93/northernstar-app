# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this app is

Northern Star Support Services — a private financial operations dashboard for an Australian NDIS (National Disability Insurance Scheme) disability support provider (Falaax Group Pty Ltd, ABN 22 671 393 070, Melbourne). It manages cash book entries, employee payroll (PAYG + superannuation + SCHADS sleepover rules), NDIS participant records with multi-budget-line plans and budget tracking, weekly schedule blocks, Connecteam timesheet Excel import, NDIS invoice generation (PDF + NDIA myplace bulk-payment CSV), expense allocation and recurring-expense tracking, and Wise banking reconciliation.

## Architecture

This is a **zero-build, single-file SPA** deployed on Netlify:

- `public/index.html` — The entire application: ~9,900 lines of HTML + CSS + vanilla JS in one file. No framework, no bundler, no npm.
- `netlify/functions/wise.js` — A serverless function that proxies requests to `api.wise.com` (keeps `WISE_API_TOKEN` off the client). **Admin only:** every request must carry `Authorization: Bearer <supabase access token>`; the function verifies it against Supabase `/auth/v1/user` (401), reads the caller's role from `staff` server-side — never from the token (403 unless `admin`), and only then checks the path. Allowed path prefixes: `v1/profiles`, `v3/profiles`, `v4/profiles`, `v1/borderless-accounts`. The `path` query param is passed through verbatim (may include its own query string). Add `?debug=1` to dump the first response item to Netlify function logs. Clients must call it through `wiseFetch(path)` in index.html, which attaches the token — never `fetch(WISE_FN_URL…)` directly.
- `netlify.toml` — Publishes `public/`, serves functions from `netlify/functions/`.
- `public/robots.txt` — `Disallow: /` (site is private; noindex).
- `migrations/*.sql` — Schema changes, run **manually** in the Supabase SQL editor. Nothing in the app executes them; every migration is written so the app degrades gracefully before it runs. Named `YYYY-MM-DD-description.sql`.

External libs are CDN-loaded: **Chart.js 4.4.1**, **@supabase/supabase-js@2**, and **SheetJS (xlsx) 0.18.5** (used by the Excel timesheet importer). pdf.js has been removed — the importer no longer reads PDFs.

The root also holds `*.md` build/fix prompt files — Claude Code work orders. Check whether each has already been applied to `index.html` before re-doing it (several already are; see "Status of build docs" below).

**These files are untracked by git** (only `CLAUDE.md`, `netlify.toml`, `netlify/functions/wise.js`, `public/*` and `migrations/*.sql` are tracked). Deleting one is unrecoverable — there is no commit to restore it from, and a spec has been lost this way before. Never delete a work order after applying it; leave it in place and record its status below.

## Running locally

Open `public/index.html` directly in a browser, or serve it with any static file server:

```bash
npx serve public
# or
python3 -m http.server 8080 --directory public
```

The Wise serverless function requires Netlify CLI for local testing:

```bash
npm install -g netlify-cli
WISE_API_TOKEN=<token> netlify dev
```

There is no build step, no `npm install`, no test suite.

## Deployment

Push to `main`. Netlify auto-deploys — `public/` is the publish directory. Live at northernstarcontrolcenter.netlify.app.

Netlify environment variables:
- `WISE_API_TOKEN` (required) — the Wise Business API token.
- `SUPABASE_SERVICE_ROLE_KEY` (optional, recommended) — lets `wise.js` read `staff` bypassing RLS when checking the caller's role. Without it the lookup uses the caller's own token and relies on the `staff` read-own-row policy. **Secret — service role bypasses all RLS, so never put it in `public/`.**
- `SUPABASE_URL` / `SUPABASE_ANON_KEY` (optional) — default to the constants in `wise.js`; both are public values already in index.html.

## Backend: Supabase

All data lives in Supabase (project `bhqjsqwbsbhjuhjwxwcp`). The anon key and project URL are embedded as `SURL`/`SKEY` (~line 996). The Supabase client is `sb2`.

**Tables:**
- `transactions` — cash book. Also carries `allocated_to` (`participant` | `company` | null) and `participant_id`, both **read only by the Expenses tab**. Also carries `wise_id` (text, digits only): the full Wise transaction id, unique where not null — see "One Wise transaction, one row".
- `employees`
- `pay_runs` — has `status` and `wise_status` fields; new runs insert with `status:'processed'`, `wise_status:'pending'`. Also carries `employee_name`, denormalised at insert (both `savePayRun` and the timesheet importer write it) because the accountant role can't read `employees`; `loadAll` falls back to it when `S.emps` is empty. Keep writing it on every new pay run. Also carries `payslip_path` (text), `payslip_saved_at` (timestamptz) and `payslip_regenerated` (boolean, default false) — see "Payslip PDFs".
- `participants` — includes `ndis_plan` (JSONB, legacy single-plan overrides) and `budget_lines` (JSONB array, current multi-line model). Save code degrades gracefully if those columns are missing. Also `pending_invoices` (JSONB array keyed by `invoice_ref`): every generated invoice not yet in `invoice_ledger`, written by `addPendingInvoice` / `removePendingInvoice`. The legacy single `pending_invoice` is still written as the newest entry and still read (`ptPendingInvoices` merges it). See "Invoice ledger entries".
- `dropdown_options`
- `staff` — one row per app login: `id` (FK to `auth.users`), `name`, `role` (`admin` | `office_manager` | `accountant`), optional `employee_id`. Read-own-row only; there are no insert/update policies, so a role can only be changed from the SQL editor. **Not yet created** — see Pending work.
- `invoice_ledger` — the real source of `S.invoiceLedger` (not `participants.invoice_files`, which is just the uploaded-PDF archive). Includes `wise_transfer_id` for payment matching (unique on its normalised digits, so one transfer pays at most one invoice), and a denormalised `participant_name` — which is why the Accountant page can list invoices with no `participants` access. Accountant gets SELECT only.
- `schedule_blocks` — the current weekly-schedule model: `participant_id`, `start_time`, `end_time`, `shift_kind`, `days_of_week`, `tolerance_mins`, `rate_mode`, `hourly_rate_source`, `manual_hourly_rate`, `flat_rate_source`, `manual_flat_rate`, `flat_hours`, `assigned_employee_ids`, `active`
- `shift_types` — **legacy**, superseded by `schedule_blocks`. Still loaded for old payslip compatibility; do not build new features on it.
- `timesheet_name_map` — maps Connecteam employee/participant name strings to app records
- `recurring_expenses` — recurring monthly expense definitions (label, expected amount, expected day of month, default allocation). Expenses tab only.
- `recurring_expense_instances` — one row per recurring expense per month (`month` is `'YYYY-MM'`), with `status` (`pending`/`paid`) and the `transaction_id` that paid it. Unique on `(recurring_expense_id, month)`. Expenses tab only.
- `dismissed_recurring_candidates` — signatures of suggested recurring expenses the operator dismissed.

`loadAll()` (~line 1200) fetches all tables on startup and populates `S`. The timesheet and expense tables load with graceful degradation (missing-table flags `S._scheduleBlocksTableMissing`, `S._recurringTableMissing`, `S._recurringInstTableMissing`, `S._dismissedCandTableMissing`) if their SQL hasn't run.

**Storage:** both buckets are **private**; only the object path is persisted, and the app mints short-lived signed URLs on demand (`createSignedUrl`). Never store a URL or call `getPublicUrl`.
- `tx-attachments` — receipt images on transactions (`transactions.attachment_path`). Policies: authenticated insert + select (no update/delete — add them before building replace/remove).
- `payslips` — saved payslip PDFs, referenced from `pay_runs.payslip_path`. Private, `application/pdf` only, 2 MB per file. Policies: select for admin/office_manager/accountant, insert for admin/office_manager, both also gated on `payslip_object_visible(name)`. **No update and no delete policy, deliberately** — see "Payslip PDFs". Created 2026-10-19.
- `invoices` — uploaded invoice PDFs, referenced from `participants.invoice_files[].path`. Policies: authenticated insert + select + delete. Created 2026-09-11; before that every upload fell back to base64 inline in `invoice_files` (`storage:'inline'`), and 14 such files (~6.6 MB) still sit in the two participant rows. They open fine; moving them into the bucket is optional follow-up.
- Other buckets in the project (`onboarding-docs`, `executed-contracts`, `sign-documents`, `participant-documents`) and tables (`onboarding_submissions`, `doc_signatures`, `agreement_drafts`) belong to anon-facing onboarding/e-sign pages outside this repo. Don't touch their policies.

**Auth:** Supabase Auth email/password (`sb2.auth.signInWithPassword` in `doLogin`) with a client-side lockout mechanism (`getLockoutState` / `setLockoutState` — 3 failed attempts → 15-minute lockout). The app only calls `loadAll()` once a session exists, so all its queries run as `authenticated`. The admin Auth user exists and has signed in (Phase 2 done); the old `APP_PW` constant has been removed. RLS lockdown (Phase 3) was run on 2026-09-12 — see Migration status.

**Roles (Phase 1 of role-based access, `migrations/2026-09-11-staff-roles.sql`):** RLS is the enforcement; the client only decides what's shown. `loadStaffRole()` resolves the signed-in user's `staff` row into `S.role` / `S.staff`; `enterApp(session)` is the single way in for both a fresh login and a restored session, and both `doLogin` and `checkAuth` go through it. A login with no `staff` row is signed out; a *missing staff table* falls back to `admin` (the pre-migration state), but every other error fails closed — never widen that fallback. `ROLE_TABS` lists each role's tabs, `canAccess(tab)` gates `nav()`, and `applyRoleNav()` removes disallowed sidebar items from the DOM. `isAdmin()` gates the Wise sync.
- **admin** — everything.
- **office_manager** — everything except anything revealing the pay of the two payroll-restricted employees (Mohamed Omer, Mohamed Falah Bashe): their `pay_runs` rows, their `employees` rows, and their payroll rows in `transactions`. Same tabs as admin.
- **accountant** — read-only `pay_runs`, `transactions` and `invoice_ledger`; no access to `employees` or `participants`, and those two sidebar items are removed. Gets one extra tab nobody else sees: **Accountant**.

**Accountant page (Phase 2, `migrations/2026-09-12-accountant-page.sql`):** `renderAccountant()` draws the whole page into the empty `#page-accountant` div — a period picker plus five read-only sections (Cash Book, Expenses, Invoices, Payroll, Tax & BAS), each with a period-scoped CSV export. **No create/edit/delete controls render here for any role**; keep it that way. Periods are Australian FY quarters (`accPeriodRange`, Q1 Jul-Sep … Q4 Apr-Jun, plus Full year) — unrelated to `buildNDISQuartersForPlan`, which is participant-plan-anchored. `accData()` is the single period filter: transactions by `date`, pay runs by `paid_date || period_end` (the anchor `exportTax` uses), invoices by `invoice_date`. Expenses exclude payroll via `expIsPayroll` so they don't double-count against the Payroll section. The GST figure is an estimate only — 1/11 of money in — because no GST is stored per transaction.

## Global state object `S`

All in-memory application state is on the global `S` object (~line 1027):

```
S = { tx, emps, runs, participants, dd, curMonth, editEmpId, ddField, ddTargetId,
      ch, wiseTransfers, invoiceLedger, _lastGenInvoice,
      shiftTypes, scheduleBlocks, tsNameMap,
      recurringExpenses, recurringInstances, dismissedCandidates }
```

The `ch` sub-object holds Chart.js instances keyed by canvas ID; use `dkc(id)` to destroy before re-rendering.

## Navigation

`nav(page)` switches views by toggling `.active` on `#page-<name>` divs, and refuses any page the current role can't reach (`canAccess`). Pages: `dashboard`, `cashbook`, `employees`, `payroll`, `tax`, `reports`, `invoices`, `participants`, `expenses`, `accountant` (accountant role only).

## Domain constants (~lines 1000–1027)

- `getSuperRate(periodEnd)` — Superannuation Guarantee: **11.5% for periods ending before 1 Jul 2026, 12% from 1 Jul 2026**. The legacy `SUPER_RATE = 0.115` constant still exists but must not be used where the period is known.
- `NDIS_SLEEPOVER_SHIFT_RATE = 311.79` — flat rate per inactive overnight shift (2026-27, MMM 1-5). **Fallback only**: `_buildInvLines` bills a budget line's own `sleepover` rate row first and uses this only for a line without one. Named constant — do NOT hardcode (the invoice modal's "Flat $…/shift" hint reads it, via `#ii-sleep-flat-rate`).
- `NDIS_SLEEPOVER_ACTIVE_INCLUDED_HRS = 2` — active hours included in the flat rate before overflow billing.
- `NDIS_SLEEPOVER_CODES` — fallback sleepover item codes, same fallback-only rule. core/community/employment/custom use `01_010_0107_1_1` (the old `01_020_0107_1_1` is not in the 2026-27 schedule). `sil: '01_820_0138_1_1'` is unreachable — every SIL line carries a `01_832_0138_1_1` row — and was deliberately left as-is.
- `SCHADS_SLEEPOVER_ALLOWANCE = 58.69` — SCHADS flat allowance per overnight shift (payroll side).
- `SCHADS_SLEEPOVER_ACTIVE_MIN_HRS = 1` — minimum active-work overtime hours per sleepover.
- `WISE_PROFILE_ID = 87229043`, `WISE_FN_URL = '/.netlify/functions/wise'`.
- `VIC_HOLIDAYS` — Victorian public holidays 2025–early 2028; detection via `checkPeriodHolidays`.

## NDIS pricing model

Per-budget-line rate tables live in the `RATE_CARDS` table (~line 6410). Each participant's `budget_lines` array carries its own type (`core`, `core_combined`, `sil`, `community`, `employment`, `custom`), management mode, funding, and optional rate overrides.

**Lines snapshot `RATE_CARDS` when they are created, and invoicing reads the snapshot (`bl.rates`), never `RATE_CARDS`.** Changing a price in `RATE_CARDS` does nothing for an existing line until its stored `rates` are migrated — SIL via `migrateSilRates2026` on load, the other cards via `migrations/2026-09-15-ndis-2026-27-non-sil-rates.sql`.

**SIL uses registration group 0138 (replaced 0115 from 1 Jul 2026), on the NDIS 2026-27 Pricing Schedule** — already updated in code:

| day_type | code | rate |
|---|---|---|
| weekday | `01_801_0138_1_1` | $73.58 |
| evening | `01_802_0138_1_1` | $81.07 |
| night | `01_803_0138_1_1` | $82.57 |
| saturday | `01_804_0138_1_1` | $103.54 |
| sunday | `01_805_0138_1_1` | $133.50 |
| public_holiday | `01_806_0138_1_1` | $163.46 |
| sleepover | `01_832_0138_1_1` | $311.79 **per shift (unit "Each"), not per hour** |
| travel_km | `01_799_0138_1_1` | $1.00/km |

**Core, community and core_combined, also on the 2026-27 Pricing Schedule** (updated 2026-09-15):

| day_type | `core` (0107) | `community` (0125) | rate |
|---|---|---|---|
| weekday | `01_011_0107_1_1` | `04_104_0125_6_1` | $73.58 |
| evening | `01_015_0107_1_1` | — | $81.07 |
| night | `01_002_0107_1_1` | — | $82.57 |
| saturday | `01_013_0107_1_1` | `04_105_0125_6_1` | $103.54 |
| sunday | `01_014_0107_1_1` | `04_106_0125_6_1` | $133.50 |
| public_holiday | `01_012_0107_1_1` | `04_102_0125_6_1` | $163.46 |
| sleepover | `01_010_0107_1_1` | — | $311.79 **per shift (unit "Each")** |
| travel_km | `01_799_0107_1_1` | `04_799_0125_6_1` | $0.99/km |

`core_combined` carries the core codes as its `daily_life` group and the community codes as its `community` group — weekday, Saturday, Sunday and public holiday only, each group on its own code — plus `01_799_0107_1_1` travel. It has no sleepover row, so its sleepovers use the `NDIS_SLEEPOVER_CODES` fallback.

Community's codes were wrong before 2026-09-15 — Saturday was `04_103` (that's Weekday Evening), Sunday `04_105` (that's Saturday), travel `04_210` (a quote-based activity item with no fixed price). Don't reintroduce them.

Employment support (Finding & Keeping a Job): `10_016_0102_5_3` "Employment Assistance" @ $83.87/hr (2026-27; was $80.06); travel `10_799_0102_5_3` @ $0.99/km. Since 2026-12-11 the card bills one line per date at the flat `any_day` rate on every day, public holidays included (no day-type switching), using the same `ii-hrs` day selector and per-date overrides as the plain card. It emits no travel-labour line, only travel km. Lines created before then snapshotted the old "Finding and Keeping a Job" description.

**Km rate is unresolved.** Every non-SIL card bills $0.99/km, SIL bills $1.00. The 2025-26 Pricing Arrangements give "up to $0.99 a kilometre" as the NDIA's reasonable contribution; the 2026-27 schedule lists the `_799` items at a notional $1.00 "Each". Not yet checked against the 2026-27 Pricing Arrangements — confirm before changing either way.

Never invent rate-suffix item codes like `_S`/`_U` — use real PAPL item codes only. SIL is billed to the NDIA via myplace bulk CSV; plan-managed lines are invoiced to the plan manager as PDFs.

**Out of scope for invoicing/service agreements (never itemise):** Support Coordination, Plan Management, Behaviour Support, Psychosocial Recovery Coaching, Consumables, Assistive Technology.

## Budget tracking

Two funding-tracking modes per budget line:

1. **Quarterly (default)** — funding split into calendar quarters from plan start to plan end, with per-quarter overrides (`ndis_plan.quarter_overrides`) and rollover math. Receipts come from paid `invoice_ledger` rows and cash-book NDIS Payment transactions (deduped by invoice ref).
2. **Monthly funding schedule** — a budget line opts in by carrying `funding_schedule` rows (`{start, end, amount}` array) plus optional `funding_opening_balance_override`. Built for Lita's SIL Stated support (17th-to-16th monthly cycle with explicit rollover). The entry UI warns if rows don't sum to the total funding amount. The quarterly path is untouched for lines without a schedule.

## Timesheet importer (Connecteam Excel)

Entry: "Import timesheets" button on the Participants page → modal (`openTsImport`, ~line 8307). Takes a **single `.xlsx` covering all employees for the fortnight** (sheet `All Employees`, filename `NSS_TIMESHEETS_YYYY-MM-DD_YYYY-MM-DD.xlsx`). This replaced the old per-employee PDF importer — pdf.js is gone. Pipeline:

- `xlParseRows(rows, fileName)` (~line 4881) — parses the sheet's array-of-arrays into one result per employee block. The browser wrapper reads the file via `XLSX.read` and guards on `typeof XLSX==='undefined'`.
- `ctMidnightMerge(rawShifts)` — merges overnight pairs (e.g. 21:00→00:00 + 00:00→06:00) into single shifts.
- `ctMatchShiftType(shift, participantId)` (~line 5081) — matches against **`schedule_blocks`** (day-of-week aware: a block not scheduled on the shift's actual weekday is never a candidate), scoring on time-window + tolerance with ±1440-min overnight handling. `shift_types` is legacy.
- `ctEnrichResults` / `ctRematchShiftTypes` — enrich parsed shifts with employee match (via `timesheet_name_map`), participant match, shift kind. Sleepover matches default `activeMins` to the SCHADS 1-hour floor, editable per shift in Stage 2 review.
- Imported sleepovers must price as **flat allowance + active hours** (same split as manual pay runs via `resolveSleepoverFlatRate`), never as plain hourly.

## Payroll

- `paygCalc(annualisedGross)` — ATO tax tables for PAYG withholding.
- Pay calculation (`calcPay`-style logic ~line 1900+) handles weekday/Sat/Sun/PH hours, sleepover shifts (flat allowance × shifts + active OT), and super via `getSuperRate(periodEnd)`.
- Pay run lifecycle: insert with `status:'processed'`, `wise_status:'pending'`; `syncPayRunWiseStatuses` advances `wise_status` when the matching Wise transfer settles; `reconcilePendingPayroll` writes settled runs into the cash book (pending runs land with `amount_out=0`), skipping Wise transfers already used in a prior reconciliation.
- Payslips: `genPayslip(id)` prints; `buildPayslipHtml(run)` builds the HTML. See "Payslip PDFs".

## Payslip PDFs

Every pay run that becomes paid gets a PDF of its payslip saved to the private `payslips` bucket. That file is **the permanent record of what the worker was paid**. The Hermes agent (Ryan) will later upload these files to each worker's Connecteam profile once the operator approves. The app itself never talks to Connecteam. Schema: `migrations/2026-10-19-pay-runs-payslip-columns.sql` and `migrations/2026-10-19-payslips-bucket.sql`.

**One template.** `buildPayslipHtml(run)` (~line 3805) is the only source of payslip content. It returns `{html}` or `{error}`. `genPayslip(id)` (~line 3998) is a thin wrapper that writes that HTML to a print window, exactly as before. The PDF is rendered from the same string. Never add a second payslip template, and never let the PDF path change words or figures.

**What a payslip shows.** It prints the full BSB and the account number masked to its last 4 digits (`xxxx 1234`), in the "Deposited to your account" box. The operator approved that on 2026-10-19. It never shows the TFN: `employees.tax_file_number` exists but is not read. Keep it that way, because the stored file goes to Connecteam. The sleepover active-hours continuation row is prefixed `+ ` (it was `&#8618;` until 2026-10-19). The arrow was swapped because the standard PDF fonts can't draw it, and the change applies to print and PDF alike.

**PDF rendering** (`payslipHtmlToPdfBlob`, ~line 4041):
- Uses jsPDF 2.5.1 `.html()` plus html2canvas 1.4.1, loaded from cdnjs **inside a hidden iframe** that holds the payslip document. jsPDF otherwise copies the element into the main page, so app CSS and payslip CSS would leak into each other.
- Output has real, selectable text in the standard Helvetica font, with nothing embedded. Files are about 11–25 KB.
- `payslipPdfAdjust` applies four PDF-only presentation fixes:
  1. It measures layout in unkerned sans-serif. Without this, words drift and spaces vanish ("PAYGtax").
  2. It promotes weight 600 to bold. jsPDF only bolds weight 700 and up.
  3. It pre-blends the `rgba` row tints over white. jsPDF ignores alpha, so they would otherwise print as solid colour.
  4. It wraps loose text in spans, so labels come out before their values in the extracted text. Ryan reads "Period: …" and "Name: …" from that text.
- Fit: the payslip shrinks to fit one A4 page, down to `PAYSLIP_MIN_SCALE` (75%). Below that it paginates (`autoPaging:'slice'`), and `payslipPdfKeepTogether` inserts spacers so no block or table row is split across a page. A sleepover's two rows count as one unit.
- Gotchas, each found the hard way:
  - Build the jsPDF options in the iframe's realm, or its `instanceof Array` check rejects them.
  - Never pass a non-zero `x`: jsPDF applies it twice to text. The fit works by widening `windowWidth` instead.
  - Size the iframe to the content height first, or jsPDF adds a blank page.
  - `autoPaging:'text'` drifts text off its boxes at reduced scale.

**Storage rules** (`savePayslipPdf`, ~line 4196):
- **Path:** `{employee_id}/{period_end}_{pay_run_id}.pdf`. It is deterministic, has no worker names, and uses only `[a-zA-Z0-9._-]` plus the folder `/`. Backfilled files use `{employee_id}/{period_end}_{pay_run_id}_regen.pdf` (not built yet).
- **Never overwrite.** Uploads use `upsert:false`, a 409 / "already exists" counts as success, and the bucket has no update or delete policy. A wrong payslip is fixed by a new versioned file (not built yet), never by replacing the old one.
- **Idempotent.** Before generating anything, it checks Storage. If the file already exists but `payslip_path` is unset, it only records the path, using the file's own `created_at` as `payslip_saved_at`. `recordPayslipPath` only fills an *empty* `payslip_path`, and checks the row count. Over the API, an RLS-blocked update returns no error and zero rows. That is how it behaves for the accountant, who can read `pay_runs` but not update it.
- **Double-fire guard.** `_payslipInFlight` makes concurrent calls for the same run share one promise.
- **Who can save:** `canSavePayslip()` allows admin and office_manager.

**When it saves.** Saving is automatic only, and covers only runs that become paid **in the current session**:
- `syncPayRunWiseStatuses` (~line 8635) checks the result of its paid write. If the update returns a row, it calls `queuePayslipSave(run)`. This is the only code path that sets `pay_runs.status='paid'`. It runs in the background from `initWiseSync` on every admin page load, and from the Payroll tab's "Refresh Wise" button. Both are admin-only.
- **`paid_date` is the planned Friday (`nextFriday`) only until the run is paid.** The write that sets `status='paid'` also sets the real date, guarded by `.eq('status','processed')`, because the payslip prints it and the PDF can't be replaced. The Wise check uses the matched transfer's Melbourne day (`wiseMelbDate`). "Mark paid" asks for it, defaulting to today in Melbourne. The run's cash-book row takes the same date, so payroll rows are dated by Melbourne day, unlike imported `WISE-` rows (UTC day). An unpaid run's payslip prints "Planned pay date:" instead of "Paid:".
- The queue (`drainPayslipQueue`) starts about 1.5 s after it is first filled and saves one run at a time.
- A failed save never blocks payment. The run stays paid, a toast says "Payslip not saved - retry", and a persistent bar (`renderPayslipRetryBar`) offers **Retry**. That bar is the only manual way to save.
- Already-paid runs are never saved implicitly. That is the backfill, a separate approved step.

**Download button.** Each paid Payroll row has a "↓" button for every role (`downloadPayslipPdf`, ~line 4287). It is **download-only: it never generates, saves or writes anything.** It opens the file through a 5-minute signed URL, using the recorded `payslip_path` or else the deterministic path. With no file it shows the toast "No saved payslip for this run." and does nothing else.

**Access enforcement.** `public.payslip_object_visible(name, require_paid)` is `SECURITY INVOKER` with `search_path=''`, and EXECUTE is revoked from `anon` and `public`. It parses the object path and returns true only if the **caller** can see a `pay_runs` row with exactly that id, employee_id and `to_char(period_end,'YYYY-MM-DD')`. Uploads also require `status='paid'`.
- Because it runs as the caller, the existing `pay_runs` RLS does the work. The restricted-payroll rule (`is_payroll_restricted_employee`) is enforced without being copied, so the bucket can't drift from the table.
- Resulting access: admin reads and saves everything. office_manager does the same except for the restricted employees. The accountant reads everything and saves nothing, mirroring its `pay_runs` read policy, including the restricted employees' runs; the operator approved that on 2026-10-19.
- Compare with `to_char`, not `period_end::text`, because `::text` output depends on `DateStyle`.

**Next.js rebuild carry-over** (`JrSince93/nss-finance-v2`):
- The bucket, `payslip_object_visible`, its two policies, and the three `pay_runs` columns live in the database, so the rebuild inherits them unchanged. Don't recreate them.
- The rebuild must:
  - keep the exact path format and the `_regen` suffix convention
  - upload with `upsert:false` and treat "already exists" as success
  - only fill an empty `payslip_path`
  - save only on the transition to paid, never by sweeping
  - render the PDF from the **same** template its print view uses
  - keep TFN off the payslip
- If it renders server-side, for example with headless Chromium, fidelity improves and the four presentation fixes above become unnecessary. Keep real, selectable text either way: Ryan reads it to confirm worker and period before uploading.

## Wise integration

Client-side functions: `fetchWiseBalance`, `fetchWiseTransfers`, `syncPayRunWiseStatuses`, `reconcilePendingPayroll`, `autoImportWiseExpenses`, `autoImportWiseIncome`, `checkWiseForInvoices`.

**The sync is admin-only** (`initWiseSync`, `refreshWiseTransfers`, `checkWiseForInvoices` all return early unless `isAdmin()`). The importers recognise a Wise payout as payroll by finding its pay run in `S.runs`; an office manager's `S.runs` is missing the payroll-restricted employees' runs, so their pay would be re-imported as visible, double-counted expenses. Keep any new Wise writer behind the same gate.

- **Automatic recheck** (`wiseRecheck`, added 2026-11-15): the Refresh Wise payroll path (statement → `syncPayRunWiseStatuses` → `reconcilePendingPayroll`, so the payslip save fires) **without the importers**, so a payout made after page load marks its run paid without a reload. One proxy call per recheck: the statement only, keyed on `WISE_AUD_BALANCE_ID`, never the activities fallback; `S.wiseTransfers` is replaced only by a good statement. Triggers: tab becomes visible; 2 and 10 min after `savePayRun`, the timesheet importer creating runs, or a **Wise** payment-file export (`scheduleWisePayrunRechecks`, fires even with the tab hidden); every 15 min while visible. The one limit is `_wiseSyncBusy`, shared with `initWiseSync` and `refreshWiseTransfers`: a recheck skips while any sync runs, the button refuses, and `initWiseSync` waits for an in-flight recheck (it must not swap `S.wiseTransfers` under the importers). "Last Wise check: HH:MM" (Melbourne) sits beside the Refresh Wise button. Expect roughly 4 calls/hr idle, plus 1 per return to the tab and 2 per pay-run event.
- **Accepted risk (2026-11-15):** `mapWiseStatementTx` sets every statement row to `status:'COMPLETED'`, so "delivered → paid → payslip saved" means Wise debited the balance, not that the worker's bank received it. A transfer that later bounces leaves its run paid with a permanent payslip. The recheck fires minutes after payment, so it is likelier than a next-day page load to catch a transfer still in flight. See Pending work 15.
- `checkWiseForInvoices` matches inbound Wise payments to `invoice_ledger` rows and stores `wise_transfer_id` to prevent double-matching.
- **Invoice ↔ payment eligibility** (`findWiseInvoiceMatches`, the "Possible payments detected on Wise" banner, and the invoice skip in `autoImportWiseIncome`): a transfer belongs to an awaiting invoice only if it is within $1, dated **on or after the invoice date**, and not already linked via `wise_transfer_id` to any invoice. Dates compare as **Melbourne days** via `wiseMelbDate(t)`, which reads the raw timestamp the mappers keep in `t.when`; `t.date` stays the UTC day because cash-book rows are dated by it. The banner pairs one-to-one, oldest invoice first, because fortnightly invoices often repeat the same amount (INV-CF-20261025 was offered a 15 Oct payment that predated it). The importer holds back every qualifying transfer, so a second same-amount payment waits until the invoice is confirmed. There is **no payer/plan-manager check**: matching is amount and date only.
- `autoImportWiseExpenses` / `autoImportWiseIncome` import Wise activity into the cash book with a `skipped` counter breakdown (payroll, already-in-cashbook, fees/conversions, incomplete, opening balances, internal jar moves, etc.).
- **Statement data only.** `fetchWiseTransfers` sets `S.wiseSource` (`statement` | `activities` | `none`), and both importers stop, with a "Wise statement unavailable — auto-import paused" toast, unless it is `statement`. The activities fallback carries bare ids, unsigned amounts and jar-balance spending, and the one import made from it (1 Nov 2026) wrote $34,343.47 of wrong rows. Compare Wise ids only via `wiseIdKey` / `wiseSameTransfer`, never `===`: the ledger may hold `TRANSFER-…` while a feed carries the bare number. A direction of `'unknown'` (unsigned amount) is neither in nor out; match with `=== 'in'` / `=== 'out'`, never `!== 'in'`. Run `node tests/wise-import-dedupe.test.js` after touching any of this.

### One Wise transaction, one row

The database, not each code path, stops duplicates. Added 2026-11-14 (`migrations/2026-11-14-transactions-wise-id.sql`, code `3b64b37`), after duplicate cash-book rows had been fixed by hand at least six times since July.

- **The key.** `transactions.wise_id` is the **full** Wise id: every digit after the last hyphen, untruncated. `TRANSFER-2433035637` from the statement and `2433035637` from the activities feed are one transaction, and both give `2433035637`. Make it only with `wiseIdFull(id)`, which must produce exactly what the migration's `regexp_replace(regexp_replace(x,'^.*-',''),'\D','','g')` produces (a test asserts this). `wiseIdKey` (8 digits) is for matching legacy `WISE-` references only; never store it as `wise_id`.
- **The indexes.**
  - `transactions_wise_id_uniq`: unique `wise_id` where not null.
  - `invoice_ledger_wise_transfer_uniq`: unique on the same expression of `wise_transfer_id`, so one transfer pays at most one invoice, whichever format was stored.
  - `transactions_wise_reference_uniq` (2026-10-13) stays. It still protects old rows that have no `wise_id`.
- **Every path that knows the Wise id sends it**, through `withWiseId(row, wid)` and `insertTolerant` / `updateTolerant` with `wise_id` optional. That covers both importers (`wiseImportInsert`), `recordInvoicePaymentTx` (shared by `confirmWisePayment` and `manualMarkPaid`), `convertDepositToPayment` and `reconcilePendingPayroll`. A new writer that knows the id must do the same.
- **A 23505 on `transactions` means "already recorded".** Skip quietly and pull the existing row into `S.tx`, but only after `wiseResolveConflict` confirms that row is the same money. A different amount means two different transactions share a number (the type prefix is dropped), and it must be surfaced, never hidden: the importers count `skipped.idConflict` and toast, and the confirm paths return `outcome:'conflict'`.
- **A 23505 on `invoice_ledger` is a real conflict, not a race.** `confirmWisePayment` refuses with an error toast and writes no cash-book row. `manualMarkPaid` saves the invoice without the contested link. Ledger writes go through `saveLedgerPayment`, which checks the error. The old code ignored it.
- **Self-heal.** An importer that finds a legacy `WISE-` row by suffix and amount fills its empty `wise_id` (`wiseSetIdOnRow`, which only ever fills an empty value). A 23505 there means two rows for one transaction already exist: it is counted in `skipped.dupFound` and toasted.
- **What the database can't dedupe:** manual entries (`saveTx`), pending payroll rows and `manualMarkPayrollPaid`, none of which know a Wise id. Rows older than the importers' 90-day window keep a null `wise_id`.
- **Missing columns.** `writeTolerant` drops **only** the column PostgREST names as missing, so a missing optional column never takes `budget_line_id` with it.

## Invoice generation

Single **Generate** button in `#m-ndis-inv` opens an inline choice (`#ndis-inv-gen-choice`): **PDF** (`genNDISInvoice`, ~line 6505), **CSV** (`genMyPlaceCSV`, ~line 6640), or **Both**. Line items build per budget line/rate card; sleepovers emit with qty = number of shifts. Note: per-line rounding in the PDF can differ by cents from NDIA's raw CSV maths — NDIA pays from the CSV figures.

## Combined plan-manager invoice (Core-CP/ASC + Employment)

Added 2026-12-11 for Lita. When the invoice tab's selected line is `core_combined`, an "Include Employment (0102)" option lists the participant's other active, plan-managed `employment` lines (`ndisInvCombinableLines`). Ticked, `ndisInvAddCombinedLines` appends that line's rows to the same invoice:
- **Same invoice otherwise.** Same `INV-CF-YYYYMMDD` ref, layout, header and Bill to, with one grand total and no subtotals.
- **One divider.** The rows sit under an "Employment Assistance (0102)" divider, placed before "Provider Travel".
- **Hours.** The rows come from the employment card's own builder: `ii-hrs` hours per day, day selector and per-date overrides, at the flat `10_016_0102_5_3` rate.
- **No Employment travel.** Travel and sleepovers are off, because Core-CP/ASC travel already covers the trip.
- **PDF and CSV.** Both use it. The PDF is what goes to My Plan Manager.
- **Core hours required.** With Employment ticked and no 0107/0125 hours in the period (day filters and per-date overrides applied), Generate is blocked by `ndisInvCombinedHasNoCore` with "No Core hours — untick Employment and generate a separate Employment invoice instead." Otherwise the invoice would be Employment-only under an `INV-CF-` ref, and its payment would credit CORE-CP/ASC.
- **Nothing ticked.** The lines array is returned untouched, and a Node test confirms a Core-only invoice is byte-identical to before.

**Double-billing guard.** `ndisInvDoubleBillOk` runs once per Generate click and asks for confirmation in two cases:
- a combined invoice overlaps an existing `INV-EMP-` invoice, or a combined `INV-CF-` from this session;
- a separate Employment invoice overlaps any `INV-CF-` invoice for a participant with a `core_combined` line.

It reads the ledger, persisted pending invoices and this session's generations.

**Payment split not built.** A combined invoice's payment credits CORE-CP/ASC (its `budget_line_id`) in full. See Pending work 16. Each line's share is kept only in session memory (`S._combinedInvoices`).

## Invoice ledger entries

How an `invoice_ledger` row gets made, rebuilt 2026-11-18 after INV-CF-20261108's row was saved and then deleted 21 seconds later by removing a different file.

- **Pending list.** `genNDISInvoice` and `genMyPlaceCSV` both call `addPendingInvoice`, which appends to `participants.pending_invoices` (re-generating a ref replaces it). Writes go one at a time through `queuePendingWrite` and select only `id`, because the participant row carries inline PDFs.
- **Candidates** (`ilPendingCandidates`): the persisted list plus this session's generations, one per ref, minus any ref the ledger already holds for that participant.
- **Ledger modal** (`openInvoiceLedgerConfirm(ptId, name, {fileName, manual})`): upload mode pre-selects the candidate whose ref is in the filename (`ilDefaultCandidate`), then an amount match, then the newest. "None of these" switches to hand entry, which shows a budget-line picker (`ilApplyManual`, guessed from the ref prefix). Manual mode is the Invoices page's **+ Add ledger entry** (`openManualLedgerEntry`, admin/office_manager only).
- **Save** (`saveInvoiceLedgerEntry`): refuses a ref the participant already has, since `invoice_ledger` has no unique index on ref. On failure the modal stays open, the error shows inside it, and nothing is cleared; there is no `local-` stand-in row any more. On success it reads the row back, toasts it, and clears only that ref from pending.
- **Re-upload**: `uploadInvoices` doesn't open the modal when the filename's ref already has a ledger row (`ilLedgerRowsForFile`); it toasts which entry it matched.
- **Remove file** (`deleteInvoiceFile`): the paid check is unchanged. A file is linked to a ledger row **by the ref in its filename only. Never reintroduce the old `invoice_date === file.date` match**, which linked every file to every entry saved the same day. The dialog (`askRemoveInvoiceFile`) defaults to **Remove file only**, and offers **Remove file and ledger entry** only when a non-paid row is linked.

## Expenses tab (expense tracker)

All of it lives in one block at the end of the script (~line 9148+), behind an `exp*` / `renderExp*` naming prefix. Schema: `migrations/2026-09-04-expense-tracker.sql`.

**Isolation is the design constraint.** Allocation and recurring-expense data are read *only* on this tab. Nothing here feeds Dashboard KPIs, charts, Cash Book totals, invoicing or payroll. Before adding anything to this block, confirm no shared render path calls into it — the only entry points are `nav('expenses')` and the tab's own "Re-check matches" button.

**Payroll never appears on this tab**, in any list, ever — it stays on the Payroll tab. `expIsPayroll(tx)` detects it (reference starting `PAYROLL-`, which covers both the `PAYROLL-PENDING-<runid>` placeholder from `savePayRun` and the reconciled `PAYROLL-<runid>` row, or a `Payroll - <name>` description; matched case-insensitively). Every transaction list goes through the single gate `expIsTrackable(tx)` = `expIsExpense(tx) && !expIsPayroll(tx)` — use it, don't call `expIsExpense` directly.

Three sections, top to bottom:

1. **Suggested recurring expenses** — `detectRecurringCandidates()` scans all of `S.tx` for expenses repeating across **2+ distinct months** (`EXP_CANDIDATE_MIN_MONTHS`), excluding payroll, anything already covered by an active `recurring_expenses` row, and dismissed signatures. Accepting one pre-fills the Mark as Recurring modal and **back-fills `recurring_expense_instances` for every month seen** as `paid` with that month's transaction linked, so the history strip isn't empty on day one. Dismissals persist a `"<normalised label>|<amount>"` signature, compared with the loose helpers rather than string equality so a later month shifting the average by a few cents can't resurrect one.
2. **Recurring expenses** — one card per active definition, showing this month's paid/pending status, the linked transaction, a 6-month history strip, and manual match/unlink.
3. **Unallocated transactions** — this month's unallocated expenses; right-click or the "Allocate ▾" button assigns to a participant or the company, or marks it recurring.

**Matching rules are shared on purpose.** `expLooseMatch(desc, label)` (substring either way, else 60%+ of the label's significant tokens present) and `expAmountMatches(amt, expected)` (within `EXP_MATCH_TOLERANCE`, 5%) are used by candidate detection, dismissal comparison, and `autoMatchRecurringInstances` alike, so a suggestion accepted today is matched by the auto-matcher next month on identical terms. Change them in one place or not at all.

An instance's `month` always derives from its **transaction's date** (`expTxMonthKey`), never the tab's selected month — the back-fill depends on this.

**Hidden instances and the Match picker** (2026-11-27):
- An instance whose month is before its expense's `tracked_since` (`expInstanceBeforeTracking`) gets no card. `expActiveClaimedTxIds`, which drives only the display lists, ignores it, so the transaction it holds still shows up. Before this rule, the Aug 2026 PDH rent was held by a hidden July instance and appeared in no list at all. The auto-matcher (`used`), near-match detection and the back-fill still count **every** linked transaction, so none of them links one transaction to two instances. Keep it that way.
- The Match picker with no search term lists unmatched expenses in the **instance's** month ±`EXP_MATCH_EDGE_DAYS` (3) days by paid date, not the tab's month. Wise rows carry the UTC day, so a payment made early on the 1st in Melbourne is dated the last day of the month before. A search also finds matched transactions, labelled with their holder (`expHolderLabel`). Picking one asks for confirmation, then `expLinkInstance` releases the old holder first, guarded on `transaction_id`, so a transaction always has exactly one holder.

**Jar sweeps and recurring matching** (2026-11-27):
- Wise jar sweeps (e.g. Lita's weekly $125 to the Lita's Groceries jar) are typed `Internal Transfer` and excluded by `expIsTrackable`. That keeps them out of Unallocated, suggestions, the participant/company lists, near-matches, bulk matches and the tax package.
- Recurring matching uses `expIsMatchable` (`expIsExpense && !expIsPayroll`), which lets internal transfers through but never payroll. It is used only in `autoMatchRecurringInstances` and `renderExpMatchList`. Between `1b29453` (29 Sep) and this change, the "Jar - Lita's Groceries" slots couldn't be matched from October onwards.
- The matcher runs whenever the Expenses tab opens or its month changes (`refreshExpenses`), not only from "Re-check matches".

**Nearest expected date** (2026-11-28): `autoMatchRecurringInstances` assigns a payment to the month whose expected date (`expected_day_of_month`, capped at the month's last day) is closest to it, out of the viewed month and the months either side. For an interval entry, only due months count. Where several payments qualify, the closest wins. This absorbs Wise's UTC dating (a charge on the 1st in Melbourne is stored as the last day of the month before) and merchants paying a few days late, with no manual month moves. Weekly entries (`cadence_weekday`), multi-payment entries and entries with no expected day keep the strict same-month rule. A payment with `expense_month` set counts only for that month: an operator's move always wins. Only the auto-matcher uses this rule. The Match picker and the cash book are unaffected, and entries billed on the 1st must carry `expected_day_of_month = 1`, not 31.

## Key conventions

- Vanilla JS only, all in one file, no build step.
- `eid(id)` = `document.getElementById(id)`; `fmt(n)` formats AUD; `tod()` returns today as `YYYY-MM-DD`; `fmtDate(d)` returns `YYYY-MM-DD`.
- Toasts: `showToast(msg, 'ok'|'err')`. Modals: `openXModal()` / `closeM('m-xxx')`. Sync indicator: `setSync('ok'|'saving'|'error')`.
- Transaction refs auto-increment via `REF_PREFIXES` (~line 1098) / `getNextRef(description)`; `[recurring]` tag flags recurring entries.
- Invisible Unicode in NDIS numbers/ABNs handled by `stripInvisibles` / `hasInvisibles` / `cleanupInvisibleChars()`.
- `#m-participant` modal width is `min(1100px, calc(100vw - 40px))` so the 7-day schedule grid (`min-width:980px`) fits without inner scrolling on desktop.

## Company & participant reference

- **Falaax Group Pty Ltd** t/a Northern Star Support Services — ABN 22 671 393 070, 12 Dimboola Rd Broadmeadows VIC 3047, 03 7057 1645, Admin@NorthernStarSupport.com. Wise BSB 774-001, account 243610957.
- **Abdi Hussein Siyad** — NDIS 431576794, plan 06/03/2026–05/03/2028, Core Flexible agency-managed; plan manager Rebecca at Capital Guardians (**Abdi only — never assume she covers other participants**).
- **Lita Lee McKenzie** — NDIS 430926284 (`participant_id 9cc220cd-113c-44a7-b401-e04506155ff6`), plan Feb 2026–Feb 2027, NSS takeover **02/07/2026**. Three live budget lines (checked 2026-12-11):
  - SIL `bl-1783271548173`, agency-managed (0138, billed via myplace, monthly funding schedule, funding $207,947.82).
  - CORE-CP/ASC `bl-1783273601383` (`core_combined`), plan-managed, quarterly funding schedule + opening balance as of 2 Jul.
  - Employment `bl-1796930877772` (`rate_card: employment`, 0102), plan-managed, separate `INV-EMP-` invoices. Funding $26,900.16, plan 17 Feb 2026 – 16 Feb 2027. Tracked as a funding schedule (four quarterly rows of $6,725.04) plus an opening balance: `period_start` 2026-11-17, `remaining_amount` $22,225.16, `as_of_date` 2026-12-11. The $4,675 spent before NSS tracked it lives only in that remaining figure; it is not a transaction or invoice, and the Feb/May/Aug periods show as "prior provider".

  All three lines have an empty `bill_to`; her plan manager identity is still unconfirmed.

## Status of build docs in this repo

Applied to `index.html` already (verify, don't redo): `fix-sil-0138-pricing.md`, `fix-merge-invoice-generate-buttons.md`, `fix-participant-modal-width.md`, `build-monthly-funding-schedule-tracker.md`, `phase5-timesheet-importer-schedule-blocks.md` (matcher now uses `schedule_blocks` with day-of-week awareness), `excel-timesheet-importer-build-prompt.md` (the PDF importer is fully replaced — SheetJS is loaded, pdf.js is gone).

**Not yet applied:**
- `fix-receipt-bucketing-by-period.md` — not applied; `parsePeriodEndFromRef` and `bucket_date` do not exist in the code, and `collectNDISReceiptsForParticipant` (~line 2466) still sets each receipt's `date` to `payment_date || invoice_date` for `bucketReceiptsByQuarter` (~line 2525) to place.

  **Latent, not observed** — the operator reports the budget tracker reading correctly, and no misbucketing has been demonstrated on real data. Quarterly windows are 3 months wide, so a payment must cross a quarter boundary to land wrong, and the `invoice_date` fallback usually sits near the service period anyway. Before doing this work, confirm it's worth doing: find receipts whose payment date and service-period end fall in different windows. The narrow-window case is the monthly funding schedule path (`computeFundingScheduleRowsForParticipant`, ~line 2597, same bucketing) — Lita's SIL 17th-to-16th cycle, where a payment landing after the 16th shifts a whole month.

  Only consumer is `renderNDISBudget` (~line 3025) on the **Reports** tab. Must not touch P&L, BAS, KPI tallies or dashboard money-in — grep every `bucketReceiptsByQuarter` call site before and after.

Data-side (Supabase, not code) — confirm executed before relying on schedule data:
- `fix-lita-schedule-blocks-data.md` — Sunday sleepover block `flat_hours` 20 → 8 (row `1418987b-…`); check for already-processed overpaid pay runs. Also the all-7-days "Evening" block overlapping the Sat/Sun-specific ones.
- `fix-duplicate-blocks-and-sleepover-totals.md` — duplicate/near-duplicate `schedule_blocks` rows for Lita (casing variants of "Sleepover"/"Evening"); query and dedupe, then verify sleepover-matched imported shifts actually flow into pay run sleepover totals (`tot.sleep`), not plain weekday hours.
- `fix-imported-sleepover-pricing.md` — verify the full import→pay-run path splits sleepovers into flat + active correctly end to end (enrichment sets `shiftKind`/`activeMins`; confirm the pay-run totals honour it).

## Migration status

Migrations run manually in the SQL editor, and nothing records that they ran — which is how `2026-08-29-budget-line-linking.sql` sat unapplied for two weeks while every later migration went in (see below). **Update this table whenever you run one**, and check it before assuming a column exists.

Verified 2026-09-12 by probing the live schema as `anon` (`?select=<column>` returns `200 []` when a column exists, `400 / 42703` when it does not; controls with invented column names were run alongside to confirm the check discriminates).

### Check the ledger first, not this prose

`public._migrations_applied` (created by `migrations/2026-09-18-migration-ledger.sql`) is a queryable record of what has actually been run. **It is the authoritative answer to "is X already applied?"** — this table is hand-maintained prose and has drifted in both directions: on 2026-09-18 it still said `2026-09-13-storage-bucket-roles` was `WRITTEN, NOT RUN` while those policies were live in production, and `2026-08-29-budget-line-linking` sat unapplied for two weeks while every later migration went in.

- **Before assuming anything about a migration**, query the ledger: `select filename, applied_at, applied_by, notes from public._migrations_applied order by filename;`. Fall back to this table's prose, or to probing the live schema, only where the ledger has no row.
- **Immediately after running any migration in the SQL editor**, insert its row — before or alongside updating this table by hand. A run that isn't recorded is the whole problem:

  ```sql
  insert into public._migrations_applied (filename, applied_by, notes)
  values ('<YYYY-MM-DD-name>.sql', '<who ran it>', '<what was verified>');
  ```

- A file in `migrations/` with **no ledger row is unknown, not unapplied**. Verify against the live schema before running it, since not every migration is safe to re-run.
- The ledger records *that* a file ran; the table below records *what it changed and how it was verified*. Keep both — neither replaces the other.
- **Who runs writes: Claude Code via MCP first, the SQL editor as fallback.** The Supabase MCP connection is configured `read_only=false` in `.mcp.json`, and writes through it can be declined at the tool's confirmation step. Both have happened. On 2026-10-13 a `DELETE` was declined, while later that day the guarded `UPDATE`s of the INV-CF-20260927 data fix succeeded. So try a write via MCP first. If, and only if, the call returns `declined`, stop. Don't retry it or route around it; hand the operator one paste-ready SQL-editor block instead. Don't record anything as MCP-run unless the call actually returned success.
- **`revoke ... from public` does not lock down a new function here.** Supabase's default privileges in `public` grant EXECUTE on every new function directly to `anon`, `authenticated` and `service_role`, so a function meant for signed-in users only also needs `revoke all on function ... from anon;`.

| Migration | Status |
|---|---|
| `2026-08-29-budget-line-linking` | **Applied 2026-09-12** — see the gap note below |
| `2026-09-04-expense-tracker` | Applied (`transactions.allocated_to`/`.participant_id`, `recurring_expenses`, `recurring_expense_instances` all present) |
| `2026-09-05-dismissed-recurring-candidates` | Applied (table present) |
| `2026-09-05-recurring-multi-occurrence` | Applied — **columns only verified**; the unique-constraint swap to `(recurring_expense_id, month, occurrence_number)` is not visible over PostgREST. If multi-occurrence inserts ever fail on the old 2-column constraint, that's the part that didn't take |
| `2026-09-05-recurring-weekday-cadence` | Applied (`cadence_weekday`) |
| `2026-09-07-recurring-interval-months` | Applied (`interval_months`, `tracked_since`) |
| `2026-09-07-transaction-notes-attachments` | Applied (`note`, `attachment_path`) |
| `2026-09-09-participant-archive` | Applied (`participants.archived_at`) |
| `2026-09-11-invoices-bucket` | **Applied — confirmed 2026-09-13.** The bucket exists with a 5 MB limit (matches the migration's `5242880`), and a `pg_policies` query on `storage.objects` shows exactly the three policies it creates: `invoices select`/`insert`/`delete`, each `to authenticated` with a `bucket_id = 'invoices'` check. (Note: bucket existence is *not* checkable with the anon key — `storage.buckets` RLS makes a bucket that definitely exists return the same `NoSuchBucket` as an invented name, and listing returns `[]`. Use `pg_policies` in the SQL editor instead.) Superseded by `2026-09-13-storage-bucket-roles` once that runs |
| `2026-09-11-staff-roles` | Applied 2026-09-12 (operator-run). Independently confirmed: `public.staff` went from `404 PGRST205` to `200` |
| `2026-09-11-rls-lockdown` | Applied 2026-09-12 (operator-run). Independently confirmed: `transactions`, `employees`, `participants`, `pay_runs` and `invoice_ledger` all returned rows to the bare anon key before, and return `[]` after |
| `2026-09-12-accountant-page` | Applied 2026-09-12 (operator-run, in order after the two above). **Not independently verified** — its `invoice_ledger` policy replacement is indistinguishable from the lockdown's over an anon probe |
| `2026-09-13-storage-bucket-roles` | **APPLIED — verified 2026-09-18, but NOT run by this session.** The full policy set was already in place when checked, and nothing records when it was executed (the project has no `supabase_migrations` history table, so the table you are reading is the only record). **Do not re-run the file as-is:** its `drop policy if exists` statements name the *old* policy names, which are gone, while `create policy` has no `if not exists` — it would raise `42710 duplicate_object` and roll the transaction back. Verified via `pg_policies` on `storage.objects`: 12 policies — the 7 anon onboarding ones untouched, plus exactly the 5 this migration creates, every one gated on `current_staff_role()`. `invoices`: select for admin/office_manager/accountant; insert and delete for admin/office_manager only. `tx-attachments`: select for all three roles (the accountant read `downloadTaxPackage()` depends on — intact); insert for admin/office_manager only. No UPDATE policy on either bucket and no DELETE on `tx-attachments`, as intended. Live checks: the real admin resolves to `admin`, sees 2 invoice objects and 12 receipts, and passes the select/insert/delete predicates; a signed-in user with no `staff` row gets `current_staff_role() = null` and sees 0 objects in both buckets, so it fails closed. Accountant and office_manager were **not** tested live — `staff` and `auth.users` each hold exactly one row (the admin), so simulating either would mean mutating the sole admin's role |
| `2026-09-14-lock-onboarding-tables` | **APPLIED — verified 2026-09-18, true apply date unknown.** Added to this table 2026-09-18: the file (commit `ab65453`) had no row here at all, so its state had to be read from the database. Live state matches the file statement for statement — RLS on both tables, and exactly the two policies it creates: `anon can submit` (INSERT only, no USING clause) and `authenticated full access` (ALL, using `true`). A live read as the `anon` role returns **0 rows** from both `onboarding_submissions` and `doc_signatures`, so the exposure it was written to close is closed. **Caveat:** anon still holds the table-level SELECT *grant* on both — this file never revokes grants, and that grant is the Supabase default on every `public` table — so protection rests entirely on RLS plus the absence of an anon SELECT policy. Adding one, or disabling RLS, re-exposes 18 rows of names, DOBs, addresses, TFN/ABN and bank details. Still open from the file's own notes: the OAIC notifiable-data-breach assessment for the already-exposed records, and replacing anon read-back with a SECURITY DEFINER token function |
| `2026-09-15-ndis-2026-27-non-sil-rates` | **RUN 2026-09-18.** Data-only (no schema change): rewrites the stored `budget_lines[].rates` on `core`, `community`, `core_combined` and `employment` lines to 2026-27 prices, and corrects community's Saturday/Sunday/travel codes. A row changes only while it still holds its exact 2025-26 default (the `migrateSilRates2026` guard), and core lines without a sleepover row get a `01_010_0107_1_1` one. Touches `rates` only, includes archived participants, idempotent. A read-only dry run on 2026-09-15 matched 15 rate rows on 2 lines: Abdi's `bl-legacy` (core) and Lita's `bl-1783273601383` (core_combined). The run updated both lines; re-running the dry run afterwards reported 0 remaining changes. **Invoices issued before it — INV-CF-20260719, -0816 and -0830 (paid) and INV-CF-20260913 (issued to Lita's plan manager, outstanding) — bill 2025-26 rates and are historical record: not corrected, not reissued.** Reload the app after running this: the participant modal writes its on-screen rate table back on save |
| `2026-09-18-schedule-block-split-times` | **RUN 2026-09-18.** Adds nullable `flat_start`, `flat_end`, `active_start`, `active_end` (type `time`, matching `start_time`/`end_time`) to `schedule_blocks`, so a sleepover block's entered flat/active windows persist instead of being re-inferred from `start_time`/`end_time` + `flat_hours`/`active_hours` every time the form reopens. Deliberately no backfill: the old rows' real windows were never recorded, so they keep null and stay on the inference path. Verified after the run: all four exist as nullable `time without time zone`, matching `start_time`/`end_time`. Pre-existing rows are null and stay on the inference path until each block is next saved, and `upsertScheduleBlockWithColumnFallback`'s strip-and-retry path (with its "DB is missing flat/active split columns" toast) is now dormant rather than load-bearing |
| `2026-09-18-participants-pending-invoice-column` | **RUN 2026-09-18.** Adds `participants.pending_invoice jsonb` (nullable, no default) — the column the invoice-generation path has been writing at ~line 7228 and clearing at ~line 8429 since it was built, which never existed. Schema only: no code ships with it, because the call sites already assume the column. Nothing to backfill; null already means "none pending". Verified after the run: nullable `jsonb`, comment applied, both participant rows null as expected. The writes at ~7228 and ~8429 now land instead of failing silently, so a generated invoice's pending link survives a reload. See Pending work item 12 |
| `2026-09-18-migration-ledger` | **RUN 2026-10-02** — the file is dated 09-18 and sat unrun for two weeks, which is itself an instance of the problem it exists to solve. Creates `public._migrations_applied` (`filename` PK, `applied_at timestamptz default now()`, `applied_by`, `notes`), enables RLS with **no policies**, revokes all privileges from `anon` and `authenticated`, and backfills 18 rows from this table's prose. Nothing in the app reads or writes it. Verified after the run: exactly 18 rows (the count its own VERIFY block predicts); `relrowsecurity` true; 0 rows in `pg_policies`; no `anon`/`authenticated` grants in `information_schema.role_table_grants` — so the SQL editor and `service_role`, both RLS-bypassing, are the only access paths, as intended. Cross-checked `ls migrations/` (19 files) against the ledger (19 rows after the jar row below): exact 1:1, no file without a row and no row pointing at a missing file. Run via Supabase MCP with the file's own `begin`/`commit` stripped because the MCP call is already transactional; nothing else was changed. **One correction applied 2026-10-03:** the file hardcodes its own row as `applied_by 'operator'`, but an agent session ran it, so that row's `applied_by` was corrected to `Claude Code via Supabase MCP, operator-authorised` and its `notes` now record the real run date. `applied_at` was already right (`now()`). If this file is ever re-run on a fresh database, expect the same wrong self-attribution and fix it again — misattribution is the exact drift the ledger exists to stop |
| `2026-09-29-jar-internal-transfers-backfill` | **RUN 2026-09-29.** Data-only (no schema change); pairs with the `index.html` change in `1b29453`. Steps A, B and D ran. Step B reclassified **10** Wise jar rows (total `amount_out` 3571.39) from `payment_type 'Wise Transfer'` to `'Internal Transfer'` **by explicit id, one UPDATE per id**, rewrote their descriptions to plain language (`Transfer to Lita's Groceries (Jar)` / `Transfer to Side Account (Jar)`), and corrected five double-dash references (`WISE--nnnnnnn` → `WISE-nnnnnnn`). **Step C was a no-op** — its guard SELECT returned a row, so the INSERT was correctly skipped: `WISE-07067382` ($2,390 in, `Transfer from Side Account (Jar)`) already existed, dated **2026-09-19**, created 2026-09-29 04:03 UTC by the live inbound importer once `1b29453` deployed and the app was next opened. That date is 09-19, not the 09-20 the file assumed — the importer takes the UTC date from the Wise payload, confirming the transaction fell before 10:00 AEST; `month` stays `'September'` either way, so no September figure changes. Keep the guard: it is what makes this file safe to re-run. Step D verified: 11 `Internal Transfer` rows, no `WISE--%` reference remaining, September in **$22,346.47** / out **$22,545.21** / net **−$198.74**, closing **$8,765.37** (matches the Wise statement for 1–29 Sep 2026), and August money out down by exactly **$3,071.39** to $19,281.98 with closing **$7,074.11 unchanged** — internal transfers still count in the running balance and the opening/closing carry, and drop out only of the operating totals. The file's foot carries a rollback block that restores the pre-backfill state exactly. Ledger row added 2026-10-02 |
| `2026-10-13-wise-reference-unique-index` | **RUN 2026-10-13** by the operator in the SQL editor (`applied_at` 2026-10-12 20:48:37 UTC), as one transaction together with `2026-10-13-expense-month`, with both `begin`/`commit` pairs replaced by a single outer one and the rollback sections omitted. Pairs with the `index.html` in-flight guard on the Wise importers, which stops one page racing itself but not two tabs. The same transaction first deleted the duplicate `d3bf2665-f49d-4f35-9e5e-9eb08b7aa3e9` (`WISE-07713285`, $2,600 out, the later-created copy, which no `recurring_expense_instances` row referenced), then ran the precheck as a `DO` block that raises, because a bare SELECT returning rows would not abort the transaction. Creates the partial unique index `transactions_wise_reference_uniq` on `reference` `where reference ~ '^WISE-[0-9]{6,8}$'`. Verified afterwards via MCP reads: the index exists with exactly that predicate; the duplicate is gone and the kept row `6ebc4352-…` is intact, still linked from instance `e6932733-…` (2026-10, `paid`); **106** importer rows and **106** distinct references. The file predicted 94, but 12 more were imported after it was written (10-04 to 10-12), so the check that matters is that the two counts are equal. `'WISE-001'` is outside the predicate and `'WISE-07713285'` inside, so `nextRefFor()` sequences and recurring series stay unconstrained |
| `2026-10-13-expense-month` | **RUN 2026-10-13**, in the same operator transaction as the index above. Adds `transactions.expense_month` (nullable `date`, no default, no backfill) and `public.move_expense_month(uuid, date)`. **The file now also revokes EXECUTE from `anon`.** That line was added to the run, then to the file, after the default ACL in `public` was found to grant EXECUTE on new functions straight to `anon`, which `revoke ... from public` doesn't touch. Verified afterwards via MCP reads: the column is `date` / nullable / no default, with 0 rows set; the function has `prosecdef` false (security invoker) and identity args `p_tx_id uuid, p_target_month date` (the file's VERIFY comment says `uuid, date`, which omits the parameter names); `proacl` is `{postgres, authenticated, service_role}`, `has_function_privilege('anon', …)` is false and `authenticated` is true, with no PUBLIC entry. The window guard, run by the operator, raised `P0001: Target month Jan 2026 is outside the allowed window (Jul 2026 to Nov 2026)`. Ledger: both rows present, `applied_by 'Moby (SQL editor)'`, ledger total 21. Read only by the Expenses tab |
| *(data fix, no file)* INV-CF-20260927 budget-line correction | **RUN 2026-10-13 by Claude Code via Supabase MCP**, operator-authorised. It ran as one `DO` block with a row-count guard per update, and all three updates hit exactly 1 row. `invoice_ledger` `743c2c86-a251-4558-8722-8bf587eba566` and `transactions` `63cd0633-42ec-4274-be91-45dfa37ac79f` moved from Lita's SIL line `bl-1783271548173` to her CORE-CP/ASC line `bl-1783273601383`; the ledger's `rate_card` changed from `sil` to `core_combined`. Her stale `participants.pending_invoice` (still INV-CF-20260927) was cleared. The ledger row had been saved with the SIL link at the ledger-confirm step, and the payment copied it onto the cash-book row, which pushed her Sep 2026 SIL period to 122%. Verified with a before/after SELECT. The code guard against a recurrence is in `722c0a3`. No `_migrations_applied` row, because the ledger is keyed by migration filename |
| `2026-10-19-pay-runs-payslip-columns` | **RUN 2026-10-19 by Claude Code via Supabase MCP**, operator-authorised (ledger `applied_at` 05:37:57 UTC). Sent with the file's `begin`/`commit` stripped, because the MCP call is already one transaction. Adds `pay_runs.payslip_path text`, `payslip_saved_at timestamptz` (both nullable, no default) and `payslip_regenerated boolean not null default false`. No backfill, and the `pay_runs` RLS is unchanged. Verified afterwards: the three columns have exactly those types and nullability; 0 of 48 rows have a path and 0 are flagged regenerated; the ledger row is present. The same check confirmed `period_end` is `date`, which the path format depends on |
| `2026-10-19-payslips-bucket` | **RUN 2026-10-19 by the operator in the SQL editor** (ledger `applied_by 'Moby (SQL editor)'`, `applied_at` 07:30:42 UTC). The MCP **declined it twice**, returning exactly `{"status":"declined"}` with no message. Per the MCP rule the third attempt was a paste. Both attempts were likely auto-declined at the MCP's confirmation step for destructive statements: the file has `drop policy if exists` and `revoke`, while Migration 1 (which went through) had neither. Creates the private `payslips` bucket (2 MB, `application/pdf`), `public.payslip_object_visible(text, boolean)` (`SECURITY INVOKER`, `search_path=''`, EXECUTE revoked from `anon` and `public`, granted to `authenticated`), and two policies on `storage.objects`: `payslips select visible pay run` and `payslips insert admin or office_manager`. No update or delete policy. Between the first decline and the paste, `period_end::text` was changed to `to_char(period_end,'YYYY-MM-DD')`. The file's own VERIFY query returned 9/9 `ok` in the SQL editor: bucket settings; policy commands exactly `INSERT,SELECT`; invoker plus fixed search path; EXECUTE `anon` false / `authenticated` true; a real paid run's path parses, as does its `_regen` form; a wrong `period_end`, `../etc/passwd` and `null` are all rejected; ledger row present. Role checks then ran via MCP as `authenticated` with simulated JWT claims, in a rolled-back transaction, 9/9 passing. The admin resolves to `admin`, sees all 48 runs, and passes the select and insert predicates (including for a restricted employee). A path whose run doesn't exist is rejected. A user with no `staff` row gets a null role, sees 0 runs and fails closed. **Not tested live:** office_manager and accountant. `staff` and `auth.users` each hold only the admin, as in the 2026-09-13 storage migration |

| `2026-10-19-close-authenticated-true-policies` | **RUN 2026-10-19 by Claude Code via Supabase MCP**, operator-authorised, as the prerequisite for the Ryan login. Nine tables had `authenticated full access` with `using (true)`: `dropdown_options`, `doc_signatures`, `dismissed_recurring_candidates`, `shift_types`, `timesheet_name_map`, `schedule_blocks`, `recurring_expenses`, `recurring_expense_instances` and `onboarding_submissions`. Any second login would have read and written all of them, including onboarding TFN and bank details. Each policy was `ALTER`ed, not dropped, to require `current_staff_role()` in admin/office_manager/accountant, so those three roles keep identical access. anon policies are untouched, which covers this repo's "don't touch" rule for the onboarding tables. Checked first: `auth.users` holds only the admin, with a `staff` row. The live nsscontracts portal sends only the anon key and never signs in. The agreement generator uses server-side functions only, and `agreement_drafts` has no policies, so it is service_role-only. Verified afterwards: 0 policies `to authenticated` with `true` remain in `public` or `storage`; all 9 carry the new predicate; ledger row present (total 24). A rolled-back check confirmed the admin still sees 18/1/8/2 rows in onboarding_submissions/doc_signatures/schedule_blocks/dropdown_options, while a signed-in user with no staff row sees 0 in each |
| `2026-10-19-ryan-role-and-connecteam-columns` | **RUN 2026-10-19 by Claude Code via Supabase MCP**, operator-authorised. Sent with `begin`/`commit` stripped; the MCP accepted it despite the `drop constraint`. `staff_role_check` now allows `ryan`. Adds `pay_runs.connecteam_payslip_id text` and `connecteam_uploaded_at timestamptz`, both nullable with no default, plus the check `pay_runs_connecteam_upload_pair` (both null or both set) and the partial unique index `pay_runs_connecteam_payslip_id_uniq`. `pay_runs` RLS is unchanged: no policy names `ryan`. Verified afterwards: constraint, columns, check and index exactly as written; 48 runs, 0 with Connecteam values; `staff` still holds only the admin; ledger row present (total 25). Note that admin and office_manager can still write the two columns through their `ALL` policies on `pay_runs`; only Ryan's path has the write-once rule |
| `2026-10-19-ryan-payslip-functions` | **RUN 2026-10-19 by Claude Code via Supabase MCP**, operator-authorised. The MCP accepted it despite the `revoke`s. Adds `ryan_payslip_eligible(uuid)`, the one definition of an eligible run: paid, path set, not regenerated, `payslip_saved_at` on/after 19 Oct 2026 00:00 Melbourne, not payroll-restricted. Only the owner and `service_role` can execute it. Also adds `ryan_pending_payslips()` and `ryan_mark_payslip_uploaded(uuid, text)`. All three are SECURITY DEFINER with `search_path=''`; the two public ones raise `42501` unless `current_staff_role()='ryan'`; EXECUTE is false for `anon` and true for `authenticated`. Verified in a block that always rolls back (it raises at the end): a run with no saved payslip is ineligible; a non-restricted run saved now is eligible; a restricted run, a run saved 18 Oct 23:59 Melbourne, and a regenerated run are each ineligible; admin and a no-staff-row user are refused `42501` by both public functions, and `authenticated` has no EXECUTE on `ryan_payslip_eligible`. A check afterwards confirmed nothing persisted (0 paths, 0 regenerated, 0 Connecteam ids). **The `ryan` success path is not tested yet:** that needs the real Ryan login and its `staff` row |
| `2026-10-19-ryan-payslips-storage-read` | **RUN 2026-10-19 by the operator in the SQL editor** (ledger `applied_by 'Moby (SQL editor)'`, `applied_at` 08:38:24 UTC, total 27). The MCP **declined** it, returning `{"status":"declined"}`, probably because of `drop policy if exists`. A read-only check right after the decline confirmed none of it had landed. Adds `ryan_payslip_object_readable(text)`: SECURITY DEFINER, `search_path=''`, EXECUTE false for `anon` and true for `authenticated`. It returns true only for role `ryan`, and only for an object whose name equals the `payslip_path` of a `ryan_payslip_eligible` run not yet uploaded, so `_regen` files and restricted employees are excluded. Also adds the SELECT-only policy `payslips select ryan pending`; the bucket's other two policies are unchanged. The file's VERIFY block returned 5/5 true in the SQL editor. Re-checked afterwards via MCP: 3 `payslips` policies (INSERT admin/office_manager, the two SELECTs); the policy text exactly as written; function ACL `{postgres, authenticated, service_role}`. The bucket held 0 objects at the time |
| *(data fix, no file)* 1 Nov 2026 Wise activities-fallback import | **RUN 2026-11-14 by the operator in the SQL editor**, in two guarded `DO` blocks (each delete pinned to id + reference + amount, one row each, and the block aborting unless both closes hit their target). The MCP **declined** the Stage A block, returning `{"status":"declined"}`; a read-only check confirmed nothing had landed. **Root cause:** on 2026-11-01 13:17 UTC the statement endpoint failed (reason unknown: the app only logged the HTTP status to the browser console, and the proxy logs nothing for an error response), and `fetchWiseTransfers` fell back to the activities feed. That feed broke three assumptions. (1) Its ids are bare (`2433035637`), while `invoice_ledger.wise_transfer_id` held `TRANSFER-2433035637`, so the importer's strict `===` missed four paid invoices and re-imported their deposits. (2) `parseWiseFormattedAmount` defaulted an unsigned amount to positive, so three Wise batch-payroll payouts came in as "Deposit - Wise_Payroll_…" income; each equals pay runs already booked as PAYROLL- rows, to the cent. (3) It covers every balance, so 11 purchases made from the Lita's Groceries jar landed as main-balance expenses. On 2026-11-02 the same feed booked that week's $125 jar sweep as $125 in. **Stage A** deleted the 4 duplicate deposits (WISE-33035637, -40584884, -56267377, -60608474: $20,945.75, with the NDIS Payment rows kept) and the 3 payroll batches (WISE-343, -10280, -2079689: $12,796.50), and corrected `47493ead-…` (WISE-6221392) to $125 out, `Internal Transfer`. **Stage B** ran after the operator matched all 11 rows to the jar statement by date, amount, merchant and transaction id; it deleted them (WISE-18232283, -49887798, -50138353, -72776531, -94775761, -04959882, -04975126, -08006021, -14295476, -14326332, -22742385: $601.22). Verified after each stage via MCP reads: after A, October close 5,971.60 and November −544.66; after B, October **6,572.82** and November **56.56**, equal to the live Wise main AUD balance; 208 rows (226 before); no re-imports. September already reconciled (8,765.37 on 29 Sep, plus the three real 30 Sep rows). The code fix (`9f1e831`) shipped before either stage ran: importers pause unless `S.wiseSource==='statement'`, an unsigned amount is direction `'unknown'`, ids compare via `wiseIdKey`, and confirm/Mark paid convert an imported deposit rather than insert. Harness: `tests/wise-import-dedupe.test.js`. No `_migrations_applied` row (no file). **Open:** why the statement call failed; check Netlify function logs for the `wise` function around 2026-11-01 13:17 UTC and 2026-11-02 00:12 UTC (a 10 s timeout is the leading suspect, Wise SCA/403 the next). The app now logs the error body |
| `2026-11-14-transactions-wise-id` | **RUN 2026-11-14 by the operator in the SQL editor** (ledger `applied_by 'Moby (SQL editor)'`, `applied_at` 12:43:57 UTC), after code `3b64b37` deployed. Not offered to the MCP, which declines DDL. Adds `transactions.wise_id text` (nullable), the check `transactions_wise_id_digits` (`wise_id ~ '^[0-9]+$'`), `transactions_wise_id_uniq` (unique `wise_id` where not null), and `invoice_ledger_wise_transfer_uniq` (unique on `regexp_replace(regexp_replace(wise_transfer_id,'^.*-',''),'\D','','g')` where not null). It backfilled the 22 `INV-` payment rows from `invoice_ledger.wise_transfer_id` (guarded to exactly 22). Prechecks run before the DDL found nothing violating either index: no transfer on two invoices, no invoice reference on two rows, no duplicated Wise suffix. The file's VERIFY returned `22 / 22 / 2 / 1`. Re-checked via MCP: both index definitions exactly as written; the check present; the column nullable `text`; all 22 values equal their ledger row's normalised id; no non-INV row has a `wise_id` yet; 208 rows and close $56.56 unchanged. **Not backfilled:** the 126 `WISE-` rows (the database holds only their last 7–8 digits) and the 58 `PAYROLL-` rows (no id stored, and same-amount same-day pairs exist). The 65 `WISE-` rows inside the importers' 90-day window self-heal on the next statement sync; the 61 older ones stay null, still covered by the reference index. The file carries a commented rollback block |
| `2026-11-18-participants-pending-invoices` | **RUN 2026-11-18 by Claude Code via Supabase MCP** (`apply_migration`, `begin`/`commit` stripped), operator-authorised (ledger `applied_at` 2026-11-17 15:38:41 UTC, total 29). Adds `participants.pending_invoices jsonb`, nullable, no default, with a column comment. Schema only: every participant's `pending_invoice` was null when it ran, so there was nothing to backfill. Verified afterwards: nullable `jsonb`, no default, 0 rows set, ledger row present. Before it ran, `writeTolerant` dropped the column from the write and only the newest pending invoice survived a reload |
| *(data fix, no file)* PDH rent Aug/Sep 2026 instance links | **RUN 2026-11-27 by Claude Code via Supabase MCP**, operator-authorised, as one guarded `DO` block. Recurring expense `7dd296a7-…` ("Sent money to PDH Trust Account", `tracked_since` 2026-08-02). Wise paid both payments early on the 1st, Melbourne time, so the importer dated them by the UTC day: `b5aa014d-…` (WISE-82732323, $2,785.71) is dated 2026-07-31 and was held by the hidden July instance `bf5e17c4-…`; `3c2761db-…` (WISE-42386911, $2,414.29) is dated 2026-08-31. The block unlinked July (back to pending), linked $2,785.71 to August `c5b75826-…` and $2,414.29 to September `634373b0-…` (each update guarded to 1 row in its prior state), then ran `move_expense_month` to set `expense_month` to 2026-08-01 and 2026-09-01. Both were inside the function's window (paid month −3/+1). Cash-book `date`s are unchanged. October `e6932733-…` is still linked to `6ebc4352-…`. The seven pending pre-tracking instances (2025-12 to 2026-06) were left in place deliberately. No `_migrations_applied` row (no file) |
| *(data fix, no file)* Startnorth Coworking slots realigned, expected day 31 → 1 | **RUN 2026-11-28 by Claude Code via Supabase MCP**, operator-authorised, as one `DO` block that raises (and so rolls back everything) on any mismatch. Startnorth bills on the 1st in Wise; the importer stores the UTC day, so each charge was dated the last day of the month before and matched one month early, leaving Sep 2026 empty. Both entries (`0d29a352-…` $51.20, `cd157505-…` $81.20). Twelve `move_expense_month` calls, **newest first**, because each needs the target slot pending and empty: 31 Aug pair (`779bf67d`, `814355eb`) → 2026-09-01; 31 Jul (`c8ed85e3`, `85b86794`) → 08-01; 30 Jun (`39ad6c24`, `a9494e0b`) → 07-01; 31 May (`7d9fceb6`, `735a6a46`) → 06-01; 30 Apr (`aec5d516`, `5339baff`) → 05-01; 31 Oct (`ba76d2e2`, `80a9786c`, really 1 Nov) → 11-01. Each step checked the row (Startnorth, `expense_month` null), its exact holder and an empty target before the call, then the function's returned source/target months and entry, and exactly one holder after. All within the function's window (paid month −3/+1). The 3 Oct pair (October's payment, made late on 4 Oct) stays in October. The 31 Oct pair held no slot, so the function only set its filing month; the November slots are filled by the matcher the next time November is viewed. The same block set `expected_day_of_month` 31 → 1 on both Startnorth entries and on PDH (`7dd296a7-…`), guarded to 3 rows. Verified afterwards: May–Oct slots hold the right pairs, April and November pending, cash-book `date`s unchanged. Pairs with the nearest-expected-date matcher change. No `_migrations_applied` row (no file) |

| *(data fix, no file)* Lita's Employment line funding schedule | **RUN 2026-12-11 by Claude Code via Supabase MCP**, operator-authorised, as one guarded `DO` block: exactly one `budget_lines` element with id `bl-1796930877772`, updated only while its `funding_schedule` was `[]` and its `funding_opening_balance_override` null, raising unless 1 row changed. Set four quarterly `funding_schedule` rows of $6,725.04 (total $26,900.16, equal to `funding_amount`) and `funding_opening_balance_override` `{period_start 2026-11-17, remaining_amount 22225.16, as_of_date 2026-12-11}`. `bill_to` untouched. Read back afterwards: the other two lines unchanged, array order kept. The app's own schedule computation, run in Node on the stored values, gives Feb/May/Aug as prior-provider and Nov 2026 current with $22,225.16 available. Not checked in a signed-in browser. No `_migrations_applied` row (no file) |

The operator also confirmed the production admin login still works after all three auth migrations.

### The budget-line-linking gap (resolved)

`2026-08-29-budget-line-linking.sql` was written on 29 Aug but **not run until 12 Sep**, though every migration dated after it had been applied. Found while auditing the `migrations/` directory against the live schema: `invoice_ledger.budget_line_id`, `invoice_ledger.rate_card` and `transactions.budget_line_id` all returned `42703 column does not exist`. Re-checked after the operator ran it — all three now return `200`, and a combined `select=budget_line_id,rate_card` also succeeds.

Nothing was broken by the delay, which is why it went unnoticed: the columns are nullable and `attributeReceiptsToLines()` falls back to string-matching `transactions.reference` against `BL_INV_PREFIXES`. The cost was the failure mode the migration exists to remove — one mistyped or truncated `invoice_ref` silently sends a payment to "Unattributed" on the Reports tab, with no structural link from invoice generation → ledger → cash book.

Two things follow from it:
- Historical rows still have null `budget_line_id`, so the prefix-matching fallback stays load-bearing for everything generated before 12 Sep. Don't delete it on the assumption the columns are now always populated.
- The lesson is the missing ledger, not this one file. A migration whose absence degrades gracefully can stay unapplied indefinitely without any symptom — hence the table above.

## Pending work

1. ~~**Staff roles, Phase 1**~~ — `migrations/2026-09-11-staff-roles.sql` was **run on 2026-09-12**. `staff` exists, and the "Allow all" policies on `pay_runs`, `employees`, `participants` and `transactions` are replaced with role policies. Remaining: scope `dropdown_options` by role, which the roles migration deliberately left alone.
2. ~~**RLS lockdown (Auth Phase 3)**~~ — `migrations/2026-09-11-rls-lockdown.sql` was **run on 2026-09-12**. Verified: `transactions`, `employees`, `participants`, `pay_runs` and `invoice_ledger` all returned real rows to the bare anon key before it ran, and return `[]` after. **This closed a live data exposure** — the anon key is embedded in `public/index.html` on a publicly reachable site, so until 12 Sep anyone with it could read employee contact details, participant NDIS numbers, DOBs and addresses, every pay run and the whole invoice ledger without authenticating.
3. **Wise proxy follow-ups** — the proxy now requires a verified Supabase token and an `admin` role (fixed 2026-09-12). Two loose ends: (a) set `SUPABASE_SERVICE_ROLE_KEY` in Netlify so the role lookup doesn't depend on the `staff` read-own-row policy; (b) once `migrations/2026-09-11-staff-roles.sql` has run, delete the "staff table missing → treat as admin" fallback in `wise.js` (and the matching one in `loadStaffRole`), since it exists only for the pre-migration state.
4. ~~**Wise auto-import bug**~~ — **RESOLVED 2026-11-14** (`9f1e831` plus the "1 Nov 2026 Wise activities-fallback import" data fix in the migration-status table). The old note said every transfer was being skipped; the failure found instead was the opposite, an activities-fallback sync that imported $34,343.47 of wrong rows. The importers are now idempotent across both Wise id formats, write only from statement-endpoint data, and never guess the sign of an unsigned amount. One follow-up remains: find out why the statement endpoint failed on 1–2 Nov (see that table row).
5. **Payroll status lifecycle** — the `status` field on `pay_runs` should follow `wise_status`: advance to `paid` only when `syncPayRunWiseStatuses` confirms the outgoing transfer settled.
6. **KPI "Money out" excludes pending payroll** — dashboard/cash-book money-out KPIs should only count payroll transactions whose pay run is `paid`.
7. **Sleepover/duplicate data fixes** — run and verify the two data-fix docs above.
8. **Expenses tab unverified in a browser** — the expense tracker's logic is covered by Node-level checks but the rendering path and its live Supabase writes have never been exercised against real data. The multi-row instance back-fill (accepting a suggested recurring expense) is the write to watch first; it relies on the `unique (recurring_expense_id, month)` constraint holding when a month already has an instance.
9. **`fix-receipt-bucketing-by-period.md`** — not applied, and **not confirmed to be a live problem**; see "Status of build docs" for how to check before spending effort on it.
10. **Accountant page follow-ups** — (a) `migrations/2026-09-12-accountant-page.sql` was **run on 2026-09-12**, in order after the staff-roles migration and the RLS lockdown (it replaces the lockdown's blanket `invoice_ledger` policy). Not independently re-verified — over an anon probe its policy replacement looks identical to the lockdown's. (b) PDF export is a deliberate fast-follow — CSV only in this pass. (c) ~~The `invoices` and `tx-attachments` storage buckets grant `authenticated`~~ — policy set confirmed 2026-09-13 via `pg_policies`, and `migrations/2026-09-13-storage-bucket-roles.sql` is **applied — confirmed 2026-09-18** (see the migration status table; it was already in place, and re-running the file verbatim would error). It scopes both buckets by role. One constraint it encodes, worth not undoing: the accountant must **keep** select on `tx-attachments`, because `downloadTaxPackage()` on the Expenses tab signs a URL for every receipt and `expenses` is in `ROLE_TABS.accountant` — revoking it fails silently, each receipt just dropping out of the ZIP as `failed`.
11. Confirm Lita's plan manager and resolve her address discrepancy (6 Maroon St vs 23 Leeward Dr, Tarneit) before finalising her participant record.
12. ~~**`participants.pending_invoice` does not exist**~~ — **RESOLVED 2026-09-18**, `migrations/2026-09-18-participants-pending-invoice-column.sql` run against production; the column now exists as nullable `jsonb`. The history is kept because the failure mode is the point. The column was never created, but the app wrote and read it. Found 2026-09-13 while mapping the schema for the Next.js rebuild: an anon `?select=pending_invoice` probe returns `42703 column does not exist`, while every other column on `participants` (including `budget_lines`, `invoice_files`, `archived_at`, `roster`) returns `200`. Controls with invented column names were run alongside, so the check discriminates.

    The write is `sb2.from('participants').update({pending_invoice:pendingInv})` (~line 7228, in the invoice-generation path) and the clear is at ~line 8429. Both are fire-and-forget `.then(...)` calls whose error branch only skips the local-state update — nothing surfaces, so this has been failing silently since it was written.

    **Impact is limited but real.** The in-memory `pt.pending_invoice` is still set by the same code paths, and `rememberPendingGenInvoice` / `_lastGenInvoice` keep the session's generated invoices, so attaching an invoice works within a session. What is lost is the *persistence* the column exists for: generate an invoice, reload before attaching it, and the pending link is gone — which is the exact failure the "keep EVERY invoice generated this session" comment at ~line 8253 was written to fix, only across reloads rather than within one. The readers at ~lines 7540 and 8278 just see nothing.

    **Two ways to close it**: add the column (`alter table public.participants add column if not exists pending_invoice jsonb;`) in a migration, which is what the code assumes; or drop the two writes and accept session-only pending state, in which case delete the readers too. Prefer the migration — the readers exist because the persistence was intended. **Done 2026-09-18:** `migrations/2026-09-18-participants-pending-invoice-column.sql` added the column, schema only, with the call sites deliberately untouched, and it has been run against production — so pending state now persists across a reload. The remaining follow-up is the last line below.

    Worth checking whether any *other* column the app writes is in the same state: this one survived because every write to it is fire-and-forget.
13. **Payslip PDFs: follow-ups** to the 2026-10-19 build (see "Payslip PDFs"). None of these is built.
    - (a) ~~**Backfill the 48 runs**~~ — **DROPPED, decided 19 Oct 2026.** Those payslips were already uploaded to Connecteam by hand, and those uploads are the originals. Regenerated copies add risk (Ryan could upload duplicates) for little value. **Ryan must only upload payslips saved at the time of payment (`payslip_regenerated = false`).** The `_regen` convention stays documented in case a backfill is ever needed. Original plan, kept for reference: backfill the 48 runs that were already paid on 2026-10-19 (32 non-restricted across 8 employees, 16 restricted across 2). This needs separate approval. Regenerate them with today's code, save them as `…_regen.pdf`, and set `payslip_regenerated = true`. **Exclude the one non-restricted hourly run that has no `day_breakdown`.** `buildPayslipHtml` would rebuild its days from the *current* roster, which may not match what was paid. The 16 restricted runs are salaried and don't need a breakdown.
    - (b) ~~**A narrow read-only role for Ryan**~~ — **database side BUILT 2026-10-19** (migrations `close-authenticated-true-policies`, `ryan-role-and-connecteam-columns`, `ryan-payslip-functions`, `ryan-payslips-storage-read`). Role `ryan` in `staff`, with no table policy anywhere. Every Ryan capability is a `ryan_*` SECURITY DEFINER function guarded by `current_staff_role()='ryan'`. Keep to that pattern when extending the role, e.g. timesheet drafts go to a staging table the operator approves in-app, never straight into `pay_runs`. Ryan calls `rpc('ryan_pending_payslips')`, then `storage.from('payslips').download(payslip_path)`, then `rpc('ryan_mark_payslip_uploaded', {p_pay_run_id, p_connecteam_payslip_id})`. Restricted employees are excluded explicitly via `is_payroll_restricted_employee`. The Auth user was created by the operator on 2026-10-19 and auto-confirmed. Its `staff` row `('Ryan (Hermes agent)', 'ryan')` was inserted that day by Claude Code via MCP; there is no insert policy. **Refusal test passed 2026-10-19:** the operator ran it in the SQL editor because the MCP declined it (it contains rolled-back UPDATE/DELETE probes). Result: `problems 0, untested 0`. It acted as Ryan in a block that always rolls back:
      - every `public` table returned 0 rows or was denied, except Ryan's own `staff` row;
      - update and delete on every table hit 0 rows or were denied (the update probe uses the first non-identity, non-generated column, because `doc_signatures.id` is `GENERATED ALWAYS`);
      - self-promotion in `staff` and inserts into `pay_runs`, `transactions` and `onboarding_submissions` were all refused;
      - Ryan saw 0 storage objects in every bucket, and every storage write was refused;
      - `ryan_payslip_eligible` and `_migrations_applied` were not reachable;
      - `ryan_pending_payslips()` returned 0 rows without error;
      - `ryan_mark_payslip_uploaded` refused a run with no saved payslip, and refused a blank Connecteam id.

      **Remaining:** the success path end to end (list, download, mark, retry returning `already_marked`), once a payslip has been saved.
    - (c) ~~**"✔ Mark paid" (`manualMarkPayrollPaid`) never sets `pay_runs.status='paid'`**~~ — **fixed 2026-10-19.** After the cash book update, it now sets `status='paid'` guarded by `.eq('status','processed')`. Only when that write returns a row does it call `queuePayslipSave(run)`, the same pattern as `syncPayRunWiseStatuses`. An RLS-blocked or failed write leaves the cash book updated and shows "Cash book updated, but pay run status not saved".
    - (d) **Versioned paths for corrected pay runs.** Files are never overwritten, so a corrected payslip needs a new path, and Ryan needs a rule for which version is current.
    - (e) **Live role check.** Sign in as an office_manager and confirm it can't list or download a restricted employee's payslip. Then sign in as the accountant and confirm it can download but the save path refuses it.
14. **Invoice double-fire.** `confirmWisePayment()` and `manualMarkPaid()` (invoice ledger, not payroll) are known to run twice on a double-click. Not yet investigated.
15. **Real Wise transfer status for payroll — to propose, not approved.** Read each payout's actual state from Wise `v1/transfers` (needs `v1/transfers` added to `wise.js`'s allow-list) so a run becomes `delivered`/`paid` only once Wise reports the transfer sent, not when the balance is debited. Related, same path: `getWiseStatusForPayRun` matches on amount and date only (its name check never excludes) and claims nothing, so two workers with equal net pay can both match one debit; and the paid write in `syncPayRunWiseStatuses` has no `.eq('status','processed')` guard. Status logic was deliberately left unchanged on 2026-11-15.
16. **Combined invoice payment split — blocked on 18 Nov ledger work.** Store each budget line's share of a combined Core-CP/ASC + Employment invoice on the pending entry and on `invoice_ledger` (new `line_splits jsonb` column; a missing column must fail the save, not be dropped by `insertTolerant`). Then split the receipt in `collectNDISReceiptsForParticipant`, pro rata when the payment is within $1 of the total, else one flagged receipt that goes to Unattributed. Comments mark both places in index.html.
