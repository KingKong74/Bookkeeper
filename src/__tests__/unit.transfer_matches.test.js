import { describe, expect, it } from 'vitest';
import { transferMatches, transactionFlows } from '../utils/transferMatches';

const accounts = ['AUD', 'AUD', 'USD'].map((currency, id) => ({ id, currency }));
const out = { id: 'out', account_id: 0, amt: -12.34, date: '2026-06-30', cat: 'expense' };
const into = { id: 'in', account_id: 1, amt: 12.34, date: '2026-07-03', cat: 'income' };

describe('transfer review', () => {
  it('finds opposite entries across a reporting boundary in either date order', () => {
    for (const date of ['2026-06-27', '2026-07-03']) {
      expect(transferMatches([out, { ...into, date }], accounts).possible).toMatchObject([{ gap: 3, ambiguous: false }]);
    }
  });
  it.each([{ account_id: 0 }, { account_id: null }, { account_id: 2 }, { amt: 12.35 }, { amt: -12.34 },
    { pending_import: true }, { date: '2026-07-04' }, { transfer_id: 'paired' }])('excludes incompatible credits %o', change => {
    expect(transferMatches([out, { ...into, ...change }], accounts).possible).toEqual([]);
  });
  it('marks competing pairs on either side and keeps confirmed pairs separate', () => {
    const rows = [out, into, { ...into, id: 'alt' }, { ...out, id: 'alt2' }];
    const { possible } = transferMatches(rows, accounts);
    expect(possible).toHaveLength(4);
    expect(possible.every(p => p.ambiguous)).toBe(true);
    const linked = rows.map((t, i) => i < 2 ? { ...t, transfer_id: 'pair' } : t);
    const result = transferMatches(linked, accounts);
    expect(result.matched).toEqual([{ id: 'out:in', out: linked[0], into: linked[1] }]);
    expect(result.possible).toMatchObject([{ out: { id: 'alt2' }, into: { id: 'alt' }, ambiguous: false }]);
  });
});

it('counts both bank movements individually and neither in combined cash flow', () => {
  const rows = [out, into].map(t => ({ ...t, transfer_id: 'pair' }));
  expect(transactionFlows([...rows, { amt: -4 }, { amt: 2 }], null)).toEqual({ totalIn: 2, totalOut: -4 });
  expect(transactionFlows([rows[0]], 0).totalOut).toBe(-12.34);
  expect(transactionFlows([rows[1]], 1).totalIn).toBe(12.34);
});

it('dismisses only the selected pair and recalculates competing matches', () => {
  const rows = [out, into, { ...into, id: 'other' }];
  const result = transferMatches(rows, accounts, new Set(['out:in']));
  expect(result.possible).toMatchObject([{ id: 'out:other', ambiguous: false }]);
  expect(result.matched).toEqual([]);
});

it('suggests a matching reference without posting, even with automatic allocation enabled', () => {
  const rows = [{ ...out, desc: 'Transfer to Savings #123456' }, { ...into, desc: 'Transfer from Everyday #123456' }];
  expect(transferMatches(rows, accounts).possible).toMatchObject([{ reference: true }]);
  expect(transferMatches(rows, accounts, null, false).possible).toEqual([]);
  expect(transferMatches(rows.map(t => ({ ...t, transfer_id: 'confirmed' })), accounts, null, false).matched).toHaveLength(1);
});
