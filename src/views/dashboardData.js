import { filterByDateRange } from '../utils/helpers';

const DAY = 86_400_000;
const date = value => new Date(value + 'T00:00:00Z');
const iso = value => value.toISOString().slice(0, 10);
export const dateLabel = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
export const monthLabel = new Intl.DateTimeFormat('en-AU', {
  month: 'long', year: 'numeric', timeZone: 'UTC',
});
export const formatDate = value => dateLabel.format(date(value));
export const formatMonth = value => monthLabel.format(date(value));

export function todayISO() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane' }).format(new Date());
}

export function getMonths(today, months) {
  const end = date(today);
  const start = new Date(end);
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() - months + 1);
  const priorStart = new Date(start);
  priorStart.setUTCMonth(priorStart.getUTCMonth() - months);
  return { from: iso(start), to: today, priorFrom: iso(priorStart) };
}

export function shiftDays(value, days) {
  return iso(new Date(+date(value) + days * DAY));
}

export function daysInRange(from, to) {
  return (+date(to) - +date(from)) / DAY + 1;
}

export function budgetMonths(from, to) {
  let start = date(from);
  let total = 0;
  while (iso(start) <= to) {
    const next = new Date(start);
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const monthEnd = shiftDays(iso(next), -1);
    total += daysInRange(iso(start), monthEnd < to ? monthEnd : to) / date(monthEnd).getUTCDate();
    start = next;
  }
  return total;
}

const liability = account => ['credit_card', 'loan'].includes(account.type);
export const liquid = account => ['checking', 'savings', 'credit_card'].includes(account.type);

export function accountBalances(accounts, transactions, asAt) {
  const totals = new Map();
  for (const row of transactions) {
    if (row.date > asAt) continue;
    totals.set(row.account_id, (totals.get(row.account_id) || 0) + row.amt);
  }
  return accounts.filter(account => !account.opening_date || account.opening_date <= asAt).map(account => {
    const opening = Number(account.opening_balance) || 0;
    return {
      account,
      balance: (liability(account) ? -Math.abs(opening) : opening) + (totals.get(account.id) || 0),
    };
  });
}

export const merchant = row => String(row.payee_id || row.payee || row.desc || '').trim().toLowerCase();

// Repeated, similarly priced expenses across multiple observed months are a proxy for fixed costs.
export function recurringExpenses(transactions, from, to) {
  const merchants = new Map();
  for (const row of filterByDateRange(transactions, from, to)) {
    const key = merchant(row);
    if (!key || row.amt >= 0) continue;
    if (!merchants.has(key)) merchants.set(key, []);
    merchants.get(key).push(row);
  }
  return new Set([...merchants].filter(([, rows]) => {
    const months = new Set(rows.map(row => row.date.slice(0, 7)));
    if (months.size < 2 || months.size !== rows.length) return false;
    const amounts = rows.map(row => -row.amt);
    return Math.max(...amounts) <= Math.min(...amounts) * 1.1;
  }).map(([key]) => key));
}

export function activitySummary(rows, recurring) {
  const result = { income: 0, expenses: 0, fixed: 0 };
  for (const row of rows) {
    if (row.amt > 0) result.income += row.amt;
    if (row.amt < 0) {
      result.expenses -= row.amt;
      if (recurring.has(merchant(row))) result.fixed -= row.amt;
    }
  }
  return { ...result, variable: result.expenses - result.fixed, net: result.income - result.expenses };
}

export function buildInsights(rows, weekly, recurring) {
  const periods = new Map();
  for (const row of rows) {
    const weekday = date(row.date).getUTCDay();
    const start = weekly ? shiftDays(row.date, -(weekday + 6) % 7) : row.date.slice(0, 7) + '-01';
    if (!periods.has(start)) periods.set(start, []);
    periods.get(start).push(row);
  }
  return [...periods].sort(([a], [b]) => a.localeCompare(b)).map(([start, entries]) => ({
    start, entries, ...activitySummary(entries, recurring),
  }));
}
