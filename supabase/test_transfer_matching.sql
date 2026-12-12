-- Run with psql -f supabase/test_transfer_matching.sql in an empty scratch database.
-- Fixture roles and tables are temporary to this transaction.
\set ON_ERROR_STOP on
begin;
set local plpgsql.check_asserts = on;
create role authenticated; create role anon;
create schema auth;
create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
create table memberships(org_id uuid,user_id uuid);
create table accounts(id uuid primary key default gen_random_uuid(),org_id uuid,label text,type text,account_group text,colour text,parent_id uuid,is_active boolean default true,created_at timestamptz);
create table transactions(id uuid primary key,org_id uuid,category_id uuid,amount numeric,date date,account_id uuid,journal_entry_id uuid,updated_at timestamptz default now(),pending_import boolean default false);
create table bank_accounts(id uuid,org_id uuid,name text,currency text default 'AUD');
create table journal_entries(id uuid primary key default gen_random_uuid(),org_id uuid,date date,description text,source text,status text default 'posted',created_at timestamptz,updated_at timestamptz);
create table journal_lines(id uuid primary key default gen_random_uuid(),journal_entry_id uuid,transaction_id uuid,account_name text,debit numeric,credit numeric,category_id uuid,bank_account_id uuid,sort_order int);
create table transaction_audit(transaction_id uuid,org_id uuid,user_id uuid,action text,changed_fields jsonb,snapshot jsonb,note text);
create function track_codex_correction() returns trigger language plpgsql as $$begin raise exception 'Unexpected correction'; end;$$;
\ir migrations/033_transfer_matches.sql
create role service_role;
alter table transactions add column description text, add column import_hash text default 'redbark:bank';
alter table bank_accounts add column type text default 'checking';
create table codex_allocations(org_id uuid,transaction_id uuid,category_id uuid,reviewed_at timestamptz,corrected_at timestamptz);
create table codex_allocation_claims(org_id uuid,transaction_id uuid,claimed_at timestamptz);
create table organisations(id uuid primary key,settings jsonb);
create function get_codex_allocation_batch(target_org uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
\ir migrations/034_codex_transfer_matching.sql
create function my_org_ids() returns setof uuid language sql security definer as $$select org_id from memberships where user_id=auth.uid()$$;
grant select on transactions to authenticated;
\ir migrations/035_transfer_suggestions.sql
do $$
declare o uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); y uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); j uuid:=gen_random_uuid(); pair uuid;
begin
insert into organisations values(o,'{"codexAllocation":{"enabled":true,"matchTransfers":true,"autoApply":false}}');
insert into memberships values(o,auth.uid());
insert into bank_accounts values(x,o,'First'),(y,o,'Second');
insert into transactions values(t,o,c,-25,current_date,x,j),(u,o,null,25,current_date+1,y,null);
insert into journal_entries(id,org_id,date,source) values(j,o,current_date,'auto_category');
insert into journal_lines(journal_entry_id,transaction_id,category_id,debit,credit) values(j,t,c,25,0);
perform set_transfer_match(o,t,u,now(),now());
select transfer_id into pair from transactions where id=t;
assert pair is not null and (select transfer_id=pair from transactions where id=u);
assert (select count(*)=4 and sum(debit)=sum(credit) from journal_lines);
assert (select sum(debit-credit)=0 from journal_lines where category_id is not null);
begin
  perform set_transfer_match(o,t,u,now(),now());
  raise exception 'bad' using errcode='22000';
exception when raise_exception then null; end;
begin
  update transactions set amount=0 where id=t;
  raise exception 'bad' using errcode='22000';
exception when raise_exception then null; end;
perform set_transfer_match(o,t,u,now(),now(),pair);
assert (select count(*)=1 and sum(debit)=25 from journal_lines);
assert (select category_id=c and transfer_id is null from transactions where id=t);
assert (select category_id is null and transfer_id is null from transactions where id=u);
assert (select count(*)=4 from transaction_audit);
insert into transactions(id,org_id,amount,date,account_id,description) values
(gen_random_uuid(),o,-45,current_date,x,'Transfer to 123456-111111111 #123456'),
(gen_random_uuid(),o,45,current_date,y,'Transfer from 123456-222222222 #123456'),
(gen_random_uuid(),o,-46,current_date,x,'Transfer to 123456-111111111 #345678'),
(gen_random_uuid(),o,46,current_date,y,'Transfer from 123456-222222222 #987654');
perform get_codex_allocation_batch(o);
update organisations set settings=jsonb_set(settings,'{codexAllocation,autoApply}','true');
perform get_codex_allocation_batch(o);
assert not exists (select from transactions where transfer_id is not null);
select id,transfer_id into t,pair from transactions where amount=-45;
select id into u from transactions where amount=45;
perform set_transfer_match(o,t,u,now(),now());
select transfer_id into pair from transactions where id=t;
perform set_transfer_match(o,t,u,now(),now(),pair);
assert exists(select from transfer_dismissals where outgoing=t and incoming=u);
update bank_accounts set type='credit_card' where id=y;
for i in 1..4 loop
 t:=gen_random_uuid();u:=gen_random_uuid();
 insert into transactions(id,org_id,amount,date,account_id,description) values
 (t,o,-50,current_date-4+i,x,'Payment to Test User #123456'),
 (u,o,50,current_date-4+i,y,'PAYMENT THANKYOU 654321');
 if i<4 then perform set_transfer_match(o,t,u,now(),now()); end if;
end loop;
perform get_codex_allocation_batch(o);
assert (select count(*)=6 from transactions where transfer_id is not null);
set local role authenticated;
insert into transfer_dismissals(org_id,outgoing,incoming) values(o,t,u) on conflict do nothing;
assert exists(select from transfer_dismissals where outgoing=t and incoming=u);
assert (select count(*)=2 from transactions where id in (t,u) and transfer_id is null and category_id is null);
reset role;
assert not has_function_privilege('authenticated','public.transfer_match_core(uuid,uuid,uuid,timestamptz,timestamptz,uuid)','execute');
end $$;
rollback;
