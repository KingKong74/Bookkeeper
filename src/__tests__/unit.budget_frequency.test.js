import { describe, it, expect } from 'vitest';
import { toMonthly, toYearly, budgetEntries } from '../views/Accounting/budgetFrequency';

describe('budget frequency', () => {
  it('converts each frequency to a monthly equivalent', () => {
    expect(toMonthly(100, 'weekly')).toBe(433.33);
    expect(toMonthly(100, 'fortnightly')).toBe(216.67);
    expect(toMonthly(100, 'monthly')).toBe(100);
    expect(toMonthly(300, 'quarterly')).toBe(100);
    expect(toMonthly(1200, 'yearly')).toBe(100);
  });
  it('converts each frequency to a yearly total', () => {
    expect(toYearly(100, 'weekly')).toBe(5200);
    expect(toYearly(100, 'fortnightly')).toBe(2600);
    expect(toYearly(100, 'monthly')).toBe(1200);
    expect(toYearly(300, 'quarterly')).toBe(1200);
    expect(toYearly(1200, 'yearly')).toBe(1200);
  });
  it('reads rows with and without a frequency', () => {
    expect(budgetEntries([
      { category_id: 'a', monthly_amount: 433.33, amount: 100, frequency: 'weekly' },
      { category_id: 'b', monthly_amount: 50 },
    ])).toEqual({ a: { amount: 100, frequency: 'weekly' }, b: { amount: 50, frequency: 'monthly' } });
    expect(budgetEntries({ c: 20 })).toEqual({ c: { amount: 20, frequency: 'monthly' } });
  });
});
