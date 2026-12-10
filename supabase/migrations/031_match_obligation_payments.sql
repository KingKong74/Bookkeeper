-- Link a posted bank entry to an obligation only when both sides have one match.
create function public.match_obligation_payments()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.settings is null then return new; end if;

  with lists as (
    select kind, case when jsonb_typeof(new.settings->kind) = 'array'
      then new.settings->kind else '[]'::jsonb end as items
    from (values ('receivables'), ('payables')) as kinds(kind)
  ), records as (
    select kind, item, position
    from lists cross join lateral jsonb_array_elements(items) with ordinality as entries(item, position)
  ), open_items as (
    select kind, position,
      case when item->>'amount' ~ '^[0-9]{1,10}(\.[0-9]{1,2})?$'
        then (item->>'amount')::numeric end as amount,
      item->>'issued' as issued,
      trim(regexp_replace(lower(coalesce(item->>'contact', '')), '[^[:alnum:]]+', ' ', 'g')) as contact,
      trim(regexp_replace(lower(coalesce(item->>'reference', '')), '[^[:alnum:]]+', ' ', 'g')) as reference
    from records
    where item->>'paidOn' is null and item->>'transactionId' is null
      and item->>'skipAutoMatch' is distinct from 'true'
  ), candidates as (
    select i.kind, i.position, t.id, t.date,
      count(*) over (partition by i.kind, i.position) as transaction_count,
      count(*) over (partition by t.id) as obligation_count
    from open_items i
    join public.transactions t on t.org_id = new.id
      and t.amount = case when i.kind = 'payables' then -i.amount else i.amount end
      and i.amount > 0
      and t.date::text >= i.issued
      and t.date <= (now() at time zone 'Australia/Brisbane')::date
      and not t.pending_import
    join public.bank_accounts b on b.id = t.account_id and b.org_id = new.id and b.currency = 'AUD'
    cross join lateral (select ' ' || trim(regexp_replace(lower(t.description), '[^[:alnum:]]+', ' ', 'g')) || ' ' as description) d
    where (length(i.reference) >= 5 and strpos(d.description, ' ' || i.reference || ' ') > 0
      or length(i.contact) >= 5 and strpos(d.description, ' ' || i.contact || ' ') > 0)
      and not exists (select 1 from records r where r.item->>'transactionId' = t.id::text)
  ), matched_lists as (
    select r.kind, jsonb_agg(
      case when c.id is null then r.item
        else r.item || jsonb_build_object('transactionId', c.id, 'paidOn', c.date) end
      order by r.position) as items
    from records r
    left join candidates c on c.kind = r.kind and c.position = r.position
      and c.transaction_count = 1 and c.obligation_count = 1
    group by r.kind
    having count(c.id) > 0
  )
  select new.settings || coalesce(jsonb_object_agg(kind, items), '{}'::jsonb)
    into new.settings
  from matched_lists;
  return new;
end;
$$;

create trigger match_obligations_on_settings_save
before update of settings on public.organisations
for each row execute function public.match_obligation_payments();

create function public.match_obligations_from_bank()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.account_id is not null and not new.pending_import then
    update public.organisations o
      set settings = o.settings
      where o.id = new.org_id
        and jsonb_path_exists(
          o.settings -> case when new.amount < 0 then 'payables' else 'receivables' end,
          '$[*] ? (@.paidOn == null && @.amount == $amount && (!exists(@.skipAutoMatch) || @.skipAutoMatch == false))',
          jsonb_build_object('amount', abs(new.amount))
        );
  end if;
  return null;
end;
$$;

revoke execute on function public.match_obligations_from_bank() from public;

create trigger match_obligations_on_bank_post
after insert or update of pending_import, account_id, amount, date, description on public.transactions
for each row execute function public.match_obligations_from_bank();

-- Check obligations already saved before the matching triggers were installed.
update public.organisations
set settings = settings
where jsonb_path_exists(settings, '$.payables[*] ? (@.paidOn == null)')
   or jsonb_path_exists(settings, '$.receivables[*] ? (@.paidOn == null)');
