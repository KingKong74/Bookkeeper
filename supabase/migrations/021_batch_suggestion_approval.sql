-- Post a bounded batch of category approvals with one journal and audit transaction.
create or replace function public.approve_suggestion_chunk(target_org uuid, picks jsonb)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  eligible jsonb;
  ledger_id uuid;
  line_order integer;
  posted_date date;
begin
  if jsonb_typeof(picks) is distinct from 'array' or jsonb_array_length(picks) > 50 then
    raise exception 'Approve up to 50 suggestions per batch.';
  end if;
  if target_org is null or not exists (select 1 from public.my_org_ids() allowed where allowed = target_org) then
    raise exception 'This organisation is unavailable.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_org::text, 0));
  perform 1 from public.pending_suggestions s
  where s.org_id = target_org and s.id in (
    select item.review_id from jsonb_to_recordset(picks) as item(review_id uuid)
  )
  order by s.id for update;
  select coalesce(jsonb_agg(to_jsonb(chosen)), '[]'::jsonb), max(chosen.date)
  into eligible, posted_date
  from (
    select t.id, t.date, t.amount, a.id as category_id, a.label as category_label,
      bank.id as bank_id, bank.name as bank_name, p.review_id, to_jsonb(t) as snapshot
    from public.transactions t
    join (
      select distinct on (item.transaction_id) item.*
      from jsonb_to_recordset(picks) as item(transaction_id uuid, category_id uuid, review_id uuid)
      order by item.transaction_id, item.category_id, item.review_id
    ) p on p.transaction_id = t.id
    join public.accounts a on a.id = p.category_id and a.org_id = target_org and a.is_active
      and a.label is not null and a.type is not null
      and not exists (select 1 from public.accounts c where c.parent_id = a.id and c.org_id = target_org and c.is_active)
    left join public.bank_accounts bank on bank.id = t.account_id and bank.org_id = target_org
    where t.org_id = target_org and t.category_id is null and not t.pending_import
      and (p.review_id is null or exists (
        select 1 from public.pending_suggestions s where s.id = p.review_id and s.source = 'codex'
          and s.org_id = target_org and s.transaction_id = t.id and s.suggested_cat_id = a.id
      ))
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
  delete from public.journal_lines l using jsonb_to_recordset(eligible) as e(id uuid)
  where l.journal_entry_id = ledger_id and l.transaction_id = e.id;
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
  ) lines(name, debit, credit, category, bank, position);

  update public.journal_entries set date = greatest(date, posted_date), updated_at = now() where id = ledger_id;
  update public.transactions t set category_id = e.category_id, journal_entry_id = ledger_id
  from jsonb_to_recordset(eligible) as e(id uuid, category_id uuid) where t.id = e.id;
  update public.pending_suggestions s set suggested_cat_id = null, reason = null
  from jsonb_to_recordset(eligible) as e(review_id uuid) where s.id = e.review_id;
  insert into public.transaction_audit (transaction_id, org_id, user_id, action, changed_fields, snapshot, note)
  select e.id, target_org, auth.uid(), 'category_changed',
    jsonb_build_object('category', jsonb_build_object('from', 'Unallocated', 'to', e.category_label)), e.snapshot,
    case when e.review_id is not null then 'Approved a Codex suggestion' else 'Approved a category suggestion' end
  from jsonb_to_recordset(eligible) as e(id uuid, category_label text, review_id uuid, snapshot jsonb);

  return jsonb_build_object('journalId', ledger_id, 'accepted',
    (select jsonb_agg(id) from jsonb_to_recordset(eligible) as e(id uuid)));
end;
$$;

revoke execute on function public.approve_suggestion_chunk(uuid, jsonb) from public, anon;
grant execute on function public.approve_suggestion_chunk(uuid, jsonb) to authenticated;


-- Keep older open tabs on the same locking order and approval logic.
create or replace function public.approve_codex_allocation(review_id uuid, expected_category uuid)
returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  review public.pending_suggestions;
  result jsonb;
begin
  select * into review from public.pending_suggestions s
  where s.id = review_id and s.source = 'codex' and s.suggested_cat_id = expected_category;
  if not found then raise exception 'This suggestion is no longer available.'; end if;

  result := public.approve_suggestion_chunk(review.org_id, jsonb_build_array(jsonb_build_object(
    'transaction_id', review.transaction_id, 'category_id', expected_category, 'review_id', review.id
  )));
  if jsonb_array_length(result->'accepted') = 0 then
    raise exception 'This transaction or category is no longer available.';
  end if;
  return (result->>'journalId')::uuid;
end;
$$;
