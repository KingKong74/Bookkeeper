import { describe, it, expect } from 'vitest';
import { merchantKey, similarFlagged } from '../utils/similarFlags';

describe('merchantKey', () => {
  it('drops reference numbers, dates, card digits and filler', () => {
    expect(merchantKey('WOOLWORTHS 1234 SYDNEY AU Card xx1234 Value Date 01/02/2026')).toBe('woolworths sydney');
    expect(merchantKey('Woolworths 5678 Sydney')).toBe('woolworths sydney');
    expect(merchantKey('UBER *TRIP HELP.UBER.COM')).toBe('uber trip');
    expect(merchantKey('12345 6789')).toBe('');
  });
});

describe('similarFlagged', () => {
  const row = (id, description, category, amount, extra = {}) => ({ id, transactions: { description, category_id: category, amount }, ...extra });
  const confirmed = row('a', 'WOOLWORTHS 1234 SYDNEY', 'groceries', -50);
  const flagged = [
    confirmed,
    row('b', 'Woolworths 9999 Sydney AU', 'groceries', -12),
    row('c', 'WOOLWORTHS 1111 SYDNEY', 'dining', -20),
    row('d', 'WOOLWORTHS 2222 SYDNEY', 'groceries', 30),
    row('e', 'COLES 1 SYDNEY', 'groceries', -40),
    row('f', 'WOOLWORTHS 3333 SYDNEY', 'groceries', -9, { reviewed_at: '2026-12-04' }),
  ];
  it('matches the same merchant, account and direction, still open', () => {
    expect(similarFlagged(confirmed, flagged).map(r => r.id)).toEqual(['b']);
  });
  it('finds nothing without a category or a merchant', () => {
    expect(similarFlagged(row('x', 'WOOLWORTHS', null, -1), flagged)).toEqual([]);
    expect(similarFlagged(row('y', '123', 'groceries', -1), flagged)).toEqual([]);
  });
});
