-- 030: budgets can be set per week, fortnight, month, quarter or year.
--   amount + frequency hold what the user entered; monthly_amount stays the monthly
--   equivalent (amount × periods per year ÷ 12) so existing readers keep working.
--   Existing rows become monthly budgets of their current amount.

alter table public.budgets
  add column if not exists frequency text not null default 'monthly',
  add column if not exists amount numeric(12, 2);

update public.budgets set amount = monthly_amount where amount is null;

alter table public.budgets
  drop constraint if exists budgets_frequency_check,
  add constraint budgets_frequency_check
    check (frequency in ('weekly', 'fortnightly', 'monthly', 'quarterly', 'yearly'));
