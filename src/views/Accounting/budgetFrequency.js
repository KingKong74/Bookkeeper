/**
 * Budget frequencies. A budget is entered as an amount per frequency; monthly_amount
 * (what the dashboard reads) is its monthly equivalent.
 */
export const FREQUENCIES = [
  { key: 'weekly',      label: 'week',      perYear: 52 },
  { key: 'fortnightly', label: 'fortnight', perYear: 26 },
  { key: 'monthly',     label: 'month',     perYear: 12 },
  { key: 'quarterly',   label: 'quarter',   perYear: 4 },
  { key: 'yearly',      label: 'year',      perYear: 1 },
];
const PER_YEAR = Object.fromEntries(FREQUENCIES.map(f => [f.key, f.perYear]));

export function toMonthly(amount, frequency = 'monthly') {
  const value = Number(amount) || 0;
  return Math.round(value * (PER_YEAR[frequency] ?? 12) / 12 * 100) / 100;
}

/** { [category_id]: { amount, frequency } } from DB rows (or a legacy { id: monthly } map). */
export function budgetEntries(budgets) {
  if (!Array.isArray(budgets)) {
    return Object.fromEntries(Object.entries(budgets || {}).map(([id, v]) => [id, { amount: Number(v) || 0, frequency: 'monthly' }]));
  }
  return Object.fromEntries(budgets.map(b => {
    const frequency = PER_YEAR[b.frequency] ? b.frequency : 'monthly';
    const amount = b.amount != null && b.frequency ? Number(b.amount) : Number(b.monthly_amount);
    return [b.category_id, { amount: amount || 0, frequency }];
  }));
}

export function toYearly(amount, frequency = 'monthly') {
  return Math.round((Number(amount) || 0) * (PER_YEAR[frequency] ?? 12) * 100) / 100;
}
