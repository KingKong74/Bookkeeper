-- Dismissal belongs to this allocation only. A fresh guess needs its own review.
alter table public.codex_allocations add column if not exists flag_dismissed boolean not null default false;
grant update (flag_dismissed) on public.codex_allocations to authenticated;

create or replace function public.reset_codex_flag_dismissal()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.flag_dismissed := false;
  return new;
end;
$$;

create or replace trigger reset_codex_flag_dismissal
before update of allocated_at on public.codex_allocations
for each row execute function public.reset_codex_flag_dismissal();

-- Same payload as 027, excluding dismissed guesses before limiting merchant history.
create or replace function public.codex_allocation_batch_payload(target_org uuid, ids uuid[])
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with config as (
    select settings->'codexAllocation' as value
    from public.organisations
    where id = target_org
  ), batch as (
    select t.id, t.description, t.amount
    from public.transactions t
    where t.org_id = target_org and t.id = any(ids)
  )
  select jsonb_build_object(
    'guidance', left(concat_ws(E'\n',
      nullif(trim(coalesce((select value->>'instructions' from config), '')), ''),
      (select 'Facts about this business:' || E'\n' || string_agg('- ' || left(trim(f), 300), E'\n')
         from config, jsonb_array_elements_text(case when jsonb_typeof(config.value->'facts') = 'array'
           then config.value->'facts' else '[]'::jsonb end) f
         where trim(f) <> '')
    ), 6000),
    'agent', jsonb_build_object(
      'minConfidence', coalesce((select case when jsonb_typeof(value->'minConfidence') = 'number'
        then greatest(0, least(100, (value->>'minConfidence')::int)) end from config), 0),
      'proposeRules', coalesce((select value->'proposeRules' <> 'false'::jsonb from config), true),
      'quality', coalesce((select case when value->>'quality' in ('fast', 'balanced', 'thorough')
        then value->>'quality' end from config), 'fast')
    ),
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
              and not exists (
                select 1 from public.codex_allocations c
                where c.org_id = t.org_id and c.transaction_id = t.id
                  and c.flag_dismissed and c.category_id = t.category_id
              )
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
    'corrections', coalesce((
      select jsonb_agg(jsonb_build_object('description', x.description, 'amount', x.amount,
        'fromCategoryId', x.category_id, 'toCategoryId', x.corrected_to) order by x.corrected_at desc)
      from (
        select t.description, t.amount, c.category_id, c.corrected_to, c.corrected_at
        from public.codex_allocations c join public.transactions t on t.id = c.transaction_id
        where c.org_id = target_org and c.corrected_to is not null and c.remember
          and exists (select 1 from batch)
        order by c.corrected_at desc
        limit 60
      ) x
    ), '[]'::jsonb),
    'suggestedAccounts', coalesce((
      select jsonb_agg(jsonb_build_object('label', x.label, 'type', x.type) order by x.label)
      from (
        select distinct on (lower(trim(c.account_proposal->>'label')))
          trim(c.account_proposal->>'label') as label, c.account_proposal->>'type' as type
        from public.codex_allocations c
        where c.org_id = target_org and c.account_proposal is not null and exists (select 1 from batch)
          and not exists (select 1 from public.accounts x where x.org_id = target_org and x.is_active
            and lower(trim(x.label)) = lower(trim(c.account_proposal->>'label')))
        order by lower(trim(c.account_proposal->>'label')), c.allocated_at desc
        limit 40
      ) x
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

revoke execute on function public.codex_allocation_batch_payload(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.codex_allocation_batch_payload(uuid, uuid[]) to service_role;
