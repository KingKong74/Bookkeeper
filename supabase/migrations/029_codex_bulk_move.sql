-- 029: move many transactions to another account in one call.
--   recategorise_transactions(org, picks): for members of the organisation. picks is
--   [{ transaction_id, category_id }], up to 500. Each transaction gets the category, its lines in
--   the auto-allocation ledger are replaced (as postCategoryJournal does one at a time), the
--   change is audited, and any Codex allocation for it is marked reviewed. The correction trigger
--   (023) records the move as a correction, as it does for a move made anywhere else.
--   Used by the Auto-categorise report's "Create and move" / "Move to" on suggested accounts.

create or replace function public.recategorise_transactions(target_org uuid, picks jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  eligible jsonb;
  ledger_id uuid;
  line_order integer;
  posted_date date;
begin
  if target_org is null or auth.uid() is null or not exists (
    select 1 from public.memberships m where m.org_id = target_org and m.user_id = auth.uid()
  ) then
    raise exception 'This organisation is unavailable.';
  end if;
  if jsonb_typeof(picks) is distinct from 'array' or jsonb_array_length(picks) > 500 then
    raise exception 'Move up to 500 transactions at a time.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_org::text, 0));
  select coalesce(jsonb_agg(to_jsonb(chosen)), '[]'::jsonb), max(chosen.date)
  into eligible, posted_date
  from (
    select t.id, t.date, t.amount, a.id as category_id, a.label as category_label,
      coalesce(old.label, 'Unallocated') as old_label,
      bank.id as bank_id, bank.name as bank_name, to_jsonb(t) as snapshot
    from public.transactions t
    join (
      select distinct on (item.transaction_id) item.*
      from jsonb_to_recordset(picks) as item(transaction_id uuid, category_id uuid)
      order by item.transaction_id
    ) p on p.transaction_id = t.id
    join public.accounts a on a.id = p.category_id and a.org_id = target_org and a.is_active
      and a.label is not null and a.type is not null
      and not exists (select 1 from public.accounts c where c.parent_id = a.id and c.org_id = target_org and c.is_active)
    left join public.accounts old on old.id = t.category_id
    left join public.bank_accounts bank on bank.id = t.account_id and bank.org_id = target_org
    where t.org_id = target_org and not t.pending_import
    order by t.id
    for update of t
  ) chosen;
  if posted_date is null then return jsonb_build_object('accepted', '[]'::jsonb); end if;

  select id into ledger_id from public.journal_entries
  where org_id = target_org and source = 'auto_category' and status = 'posted'
  order by created_at, id limit 1;
  if ledger_id is null then
    insert into public.journal_entries (org_id, date, description, source)
    values (target_org, posted_date, 'General Ledger — Auto Allocations', 'auto_category')
    returning id into ledger_id;
  end if;
  -- Old lines (originals and reversals) for these transactions, wherever the ledger keeps them.
  delete from public.journal_lines l using jsonb_to_recordset(eligible) as e(id uuid)
  where l.transaction_id = e.id and l.journal_entry_id in (
    select j.id from public.journal_entries j where j.org_id = target_org and j.source = 'auto_category');
  select coalesce(max(sort_order), -1) + 1 into line_order
  from public.journal_lines where journal_entry_id = ledger_id;

  insert into public.journal_lines
    (journal_entry_id, transaction_id, account_name, debit, credit, category_id, bank_account_id, sort_order)
  select ledger_id, e.id, lines.name, lines.debit, lines.credit, lines.category, lines.bank,
    line_order + (row_number() over (order by e.id, lines.position))::integer - 1
  from jsonb_to_recordset(eligible) as e(id uuid, amount numeric, category_id uuid, category_label text, bank_id uuid, bank_name text)
  cross join lateral (values
    (e.category_label, greatest(-e.amount, 0), greatest(e.amount, 0), e.category_id, null::uuid, 0),
    (coalesce(e.bank_name, 'Suspense / Clearing'), greatest(e.amount, 0), greatest(-e.amount, 0), null::uuid, e.bank_id, 1)
  ) lines(name, debit, credit, category, bank, position)
  where e.amount <> 0;

  update public.journal_entries set date = greatest(date, posted_date), updated_at = now() where id = ledger_id;
  update public.transactions t set category_id = e.category_id, journal_entry_id = ledger_id
  from jsonb_to_recordset(eligible) as e(id uuid, category_id uuid) where t.id = e.id;
  update public.codex_allocations c set reviewed_at = now()
  from jsonb_to_recordset(eligible) as e(id uuid)
  where c.org_id = target_org and c.transaction_id = e.id;
  insert into public.transaction_audit (transaction_id, org_id, user_id, action, changed_fields, snapshot, note)
  select e.id, target_org, auth.uid(), 'category_changed',
    jsonb_build_object('category', jsonb_build_object('from', e.old_label, 'to', e.category_label)), e.snapshot,
    'Moved from the Auto-categorise report'
  from jsonb_to_recordset(eligible) as e(id uuid, category_label text, old_label text, snapshot jsonb);

  return jsonb_build_object('journalId', ledger_id, 'accepted',
    (select jsonb_agg(id) from jsonb_to_recordset(eligible) as e(id uuid)));
end;
$$;
revoke execute on function public.recategorise_transactions(uuid, jsonb) from public, anon;
grant execute on function public.recategorise_transactions(uuid, jsonb) to authenticated;
