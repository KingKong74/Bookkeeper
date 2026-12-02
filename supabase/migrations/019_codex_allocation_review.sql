alter table public.pending_suggestions
  add column if not exists rule_note text,
  drop constraint if exists pending_suggestions_source_check,
  add constraint pending_suggestions_source_check
    check (source in ('merchant_intel', 'rule', 'manual', 'codex'));

create index if not exists transactions_codex_feed
  on public.transactions (org_id, date, id)
  where category_id is null and not pending_import and import_hash like 'redbark:%';

create or replace function public.get_codex_allocation_batch(target_org uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with config as (
    select settings->'codexAllocation' as value
    from public.organisations
    where id = target_org and settings->'codexAllocation'->'enabled' = 'true'::jsonb
  ), batch as (
    select t.id, t.description, t.amount
    from public.transactions t cross join config
    where t.org_id = target_org
      and t.category_id is null and not t.pending_import
      and t.import_hash like 'redbark:%'
      and t.date >= coalesce((config.value->>'startOn')::date, current_date)
      and not exists (
        select 1 from public.pending_suggestions p
        where p.org_id = target_org and p.transaction_id = t.id and p.source <> 'merchant_intel'
      )
    order by t.date desc, t.id
    limit 24
  )
  select jsonb_build_object(
    'guidance', left(coalesce((select value->>'instructions' from config), ''), 6000),
    'transactions', coalesce((
      select jsonb_agg(to_jsonb(b) || jsonb_build_object('history', coalesce((
        select jsonb_agg(to_jsonb(h)) from (
          select recent.category_id, count(*) as examples
          from (
            select t.category_id
            from public.transactions t
            where t.org_id = target_org and t.category_id is not null and not t.pending_import
              and lower(trim(t.description)) = lower(trim(b.description))
              and sign(t.amount) = sign(b.amount)
            order by t.date desc, t.id
            limit 12
          ) recent
          group by recent.category_id
          order by count(*) desc, recent.category_id
        ) h
      ), '[]'::jsonb)))
      from batch b
    ), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'label', a.label, 'type', a.type, 'group', a.account_group) order by a.code, a.id)
      from public.accounts a where a.org_id = target_org and a.is_active and a.label is not null and a.type is not null
        and not exists (select 1 from public.accounts c where c.parent_id = a.id and c.org_id = target_org and c.is_active)
        and exists (select 1 from batch)
    ), '[]'::jsonb),
    'rules', coalesce((
      select jsonb_agg(jsonb_build_object(
        'keyword', r.keyword, 'categoryId', r.category_id, 'direction', r.direction,
        'amount', r.amt_exact, 'minimum', r.amt_min, 'maximum', r.amt_max
      ) order by r.sort_order, r.id)
      from public.auto_cat_rules r where r.org_id = target_org and exists (select 1 from batch)
    ), '[]'::jsonb)
  );
$$;

create or replace function public.save_codex_allocation_batch(target_org uuid, reviews jsonb)
returns void
language sql security invoker set search_path = ''
as $$
  insert into public.pending_suggestions
    (org_id, transaction_id, suggested_cat_id, confidence, reason, source, rule_note)
  select target_org, t.id, a.id, 'medium', nullif(left(review.reason, 400), ''), 'codex', nullif(left(review.rule_note, 600), '')
  from jsonb_to_recordset(reviews) as review(transaction_id uuid, category_id uuid, reason text, rule_note text)
  join public.transactions t on t.id = review.transaction_id and t.org_id = target_org
    and t.category_id is null and not t.pending_import and t.import_hash like 'redbark:%'
  left join public.accounts a on a.id = review.category_id and a.org_id = target_org and a.is_active
    and a.label is not null and a.type is not null
    and not exists (select 1 from public.accounts c where c.parent_id = a.id and c.org_id = target_org and c.is_active)
  join public.organisations o on o.id = t.org_id and o.settings->'codexAllocation'->'enabled' = 'true'::jsonb
    and t.date >= coalesce((o.settings->'codexAllocation'->>'startOn')::date, current_date)
  on conflict (org_id, transaction_id) do update
    set suggested_cat_id = excluded.suggested_cat_id, suggested_payee = null,
        confidence = excluded.confidence, reason = excluded.reason, source = excluded.source, rule_note = excluded.rule_note
    where pending_suggestions.source = 'merchant_intel';
$$;

revoke execute on function public.get_codex_allocation_batch(uuid) from public, anon, authenticated;
revoke execute on function public.save_codex_allocation_batch(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.get_codex_allocation_batch(uuid) to service_role;
grant execute on function public.save_codex_allocation_batch(uuid, jsonb) to service_role;

create or replace function public.approve_codex_allocation(review_id uuid, expected_category uuid)
returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  review public.pending_suggestions;
  txn public.transactions;
  category_label text;
  bank_name text;
  ledger_id uuid;
  line_order integer;
begin
  select * into review from public.pending_suggestions
  where id = review_id and source = 'codex' and suggested_cat_id = expected_category
  for update;
  if not found then raise exception 'This suggestion is no longer available.'; end if;

  select * into txn from public.transactions
  where id = review.transaction_id and org_id = review.org_id and category_id is null and not pending_import
  for update;
  if not found then raise exception 'This transaction has already been allocated or removed.'; end if;

  select a.label into category_label from public.accounts a
  where a.id = expected_category and a.org_id = txn.org_id and a.is_active and a.type is not null
    and not exists (select 1 from public.accounts c where c.parent_id = a.id and c.org_id = a.org_id and c.is_active);
  if category_label is null then raise exception 'This category is no longer assignable.'; end if;

  select name into bank_name from public.bank_accounts where id = txn.account_id and org_id = txn.org_id;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(txn.org_id::text, 0));
  select id into ledger_id from public.journal_entries
  where org_id = txn.org_id and source = 'auto_category' and status = 'posted'
  order by created_at, id limit 1;
  if ledger_id is null then
    insert into public.journal_entries (org_id, date, description, source)
    values (txn.org_id, txn.date, 'General Ledger — Auto Allocations', 'auto_category')
    returning id into ledger_id;
  end if;

  -- Replace this transaction's earlier auto-allocation or reversal lines, as manual allocation does.
  delete from public.journal_lines where journal_entry_id = ledger_id and transaction_id = txn.id;
  select coalesce(max(sort_order), -1) + 1 into line_order from public.journal_lines where journal_entry_id = ledger_id;
  insert into public.journal_lines
    (journal_entry_id, transaction_id, account_name, debit, credit, category_id, bank_account_id, sort_order)
  values
    (ledger_id, txn.id, category_label, greatest(-txn.amount, 0), greatest(txn.amount, 0), expected_category, null, line_order),
    (ledger_id, txn.id, coalesce(bank_name, 'Suspense / Clearing'), greatest(txn.amount, 0), greatest(-txn.amount, 0),
      null, case when bank_name is not null then txn.account_id end, line_order + 1);

  update public.journal_entries set date = greatest(date, txn.date), updated_at = now() where id = ledger_id;
  update public.transactions set category_id = expected_category, journal_entry_id = ledger_id where id = txn.id;
  update public.pending_suggestions
    set suggested_cat_id = null, reason = null where id = review.id;
  insert into public.transaction_audit (transaction_id, org_id, user_id, action, changed_fields, snapshot, note)
    values (txn.id, txn.org_id, auth.uid(), 'category_changed',
      jsonb_build_object('category', jsonb_build_object('from', 'Unallocated', 'to', category_label)),
      to_jsonb(txn), 'Approved a Codex suggestion');
  return ledger_id;
end;
$$;

revoke execute on function public.approve_codex_allocation(uuid, uuid) from public, anon;
grant execute on function public.approve_codex_allocation(uuid, uuid) to authenticated;
