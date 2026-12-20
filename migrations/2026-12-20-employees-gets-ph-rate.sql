-- 2026-12-20-employees-gets-ph-rate.sql
--
-- WHY
-- "Gets public holiday rate" tick box on each hourly worker's profile.
--   true  : a public holiday pays ph_rate (or 2.25x when blank), as before.
--   false : wages ignore public holidays; the day of the week alone decides.
-- Wages only. NDIS invoicing does not read this column.
--
-- Default false for existing and new workers. Three workers start ticked so
-- their holiday pay stays exactly as it was, until the operator decides.
--
-- RUN BEFORE deploying the matching index.html: the profile screen writes the
-- column. The old index.html ignores it.
-- RLS: unchanged; employees' existing row policies cover the new column.

begin;

alter table public.employees
  add column if not exists gets_ph_rate boolean not null default false;

comment on column public.employees.gets_ph_rate is
  'Profile tick box "Gets public holiday rate". true: public holidays pay ph_rate (2.25x pay_rate when blank). false: wages ignore public holidays, day of week only. Wages only, never NDIS billing.';

-- Matched on id AND name; anything other than exactly 3 rows aborts the lot.
do $$
declare n int;
begin
  update public.employees e
     set gets_ph_rate = true
    from (values
      ('19fb1846-53eb-4afc-b68d-41114ea301f2'::uuid, 'Abdikadir A Aden'),
      ('732a0ebe-dbd8-41cc-b64c-fc6db7e98bd2'::uuid, 'Naomi Jerobon'),
      ('1d79d007-5760-40b3-a3c9-039839afc0a7'::uuid, 'Hamza Osman')
    ) as t(id, name)
   where e.id = t.id and e.name = t.name;
  get diagnostics n = row_count;
  if n <> 3 then
    raise exception 'expected 3 workers to tick, matched %', n;
  end if;
end $$;

insert into public._migrations_applied (filename, applied_by, notes)
values ('2026-12-20-employees-gets-ph-rate.sql',
        'Claude Code via Supabase MCP, operator-authorised',
        'employees.gets_ph_rate boolean not null default false; ticked for Abdikadir A Aden, Naomi Jerobon, Hamza Osman.')
on conflict (filename) do nothing;

commit;

-- VERIFY: exactly the three names above.
-- select name from public.employees where gets_ph_rate order by name;
--
-- ROLLBACK (deploy the previous index.html first)
-- alter table public.employees drop column if exists gets_ph_rate;
-- delete from public._migrations_applied where filename='2026-12-20-employees-gets-ph-rate.sql';
