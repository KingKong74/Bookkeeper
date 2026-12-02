alter table public.pending_suggestions
  add column if not exists review_flag text check (
    review_flag in ('none', 'uncertain', 'transfer_refund', 'rule_conflict', 'unusual')
  );

create or replace function public.save_codex_allocation_batch(target_org uuid, reviews jsonb)
returns void
language sql security invoker set search_path = ''
as $$
  insert into public.pending_suggestions
    (org_id, transaction_id, suggested_cat_id, confidence, reason, source, rule_note, review_flag)
  select target_org, t.id, a.id, 'medium', nullif(left(review.reason, 400), ''), 'codex', nullif(left(review.rule_note, 600), ''), review.review_flag
  from jsonb_to_recordset(reviews) as review(transaction_id uuid, category_id uuid, reason text, rule_note text, review_flag text)
  join public.transactions t on t.id = review.transaction_id and t.org_id = target_org
    and t.category_id is null and not t.pending_import
  left join public.accounts a on a.id = review.category_id and a.org_id = target_org and a.is_active
    and a.label is not null and a.type is not null
    and not exists (select 1 from public.accounts c where c.parent_id = a.id and c.org_id = target_org and c.is_active)
  join public.organisations o on o.id = t.org_id
  where exists (select 1 from public.codex_allocation_requests q where q.org_id = target_org and q.transaction_id = t.id)
    or (t.import_hash like 'redbark:%' and o.settings->'codexAllocation'->'enabled' = 'true'::jsonb
      and t.date >= coalesce((o.settings->'codexAllocation'->>'startOn')::date, current_date))
  on conflict (org_id, transaction_id) do update
    set suggested_cat_id = excluded.suggested_cat_id, suggested_payee = null,
        confidence = excluded.confidence, reason = excluded.reason, source = excluded.source, rule_note = excluded.rule_note, review_flag = excluded.review_flag
    where pending_suggestions.source = 'merchant_intel';

  delete from public.codex_allocation_requests q
  where q.org_id = target_org and q.transaction_id in (
    select review.transaction_id from jsonb_to_recordset(reviews) as review(transaction_id uuid)
  );
$$;

create or replace function public.get_codex_allocation_batch(target_org uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with config as (
    select settings->'codexAllocation' as value
    from public.organisations
    where id = target_org
  ), batch as (
    select t.id, t.description, t.amount
    from public.transactions t cross join config
    where t.org_id = target_org
      and t.category_id is null and not t.pending_import
      and (
        exists (select 1 from public.codex_allocation_requests q where q.org_id = target_org and q.transaction_id = t.id)
        or (t.import_hash like 'redbark:%' and config.value->'enabled' = 'true'::jsonb
          and t.date >= coalesce((config.value->>'startOn')::date, current_date))
      )
      and not exists (
        select 1 from public.pending_suggestions p
        where p.org_id = target_org and p.transaction_id = t.id and p.source <> 'merchant_intel'
      )
    order by exists (select 1 from public.codex_allocation_requests q
      where q.org_id = target_org and q.transaction_id = t.id) desc, t.date desc, t.id
    limit 24
  )
  select jsonb_build_object(
    'guidance', left(coalesce((select value->>'instructions' from config), ''), 6000),
    'transactions', coalesce((
      select jsonb_agg(to_jsonb(b) || jsonb_build_object('history', coalesce((
        select jsonb_agg(to_jsonb(h)) from (
          select recent.category_id, count(*) as examples,
            min(abs(recent.amount)) as min_amount, max(abs(recent.amount)) as max_amount
          from (
            select t.category_id, t.amount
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
