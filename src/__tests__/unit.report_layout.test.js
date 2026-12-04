import { describe, it, expect } from 'vitest';
import { plItems, bsItems, resolveLayout, layoutToSave, sectionBlocks, PL_SECTIONS, BS_SECTIONS, defaultGroupOf } from '../views/Reports/reportLayout';

const cats = [
  { id: 'sw', l: 'Salary & Wages', t: 'income', ac: 'Revenue' },
  { id: 'vin', l: 'Vincents', t: 'income', ac: 'Revenue', parent_id: 'sw' },
  { id: 'wow', l: 'Woolworths Ltd', t: 'income', ac: 'Revenue', parent_id: 'sw' },
  { id: 'int', l: 'Interest Received', t: 'income', ac: 'Revenue' },
  { id: 'elec', l: 'Electricity', t: 'expense', ac: 'Utilities' },
  { id: 'net', l: 'Internet', t: 'expense', ac: 'Utilities' },
  { id: 'gym', l: 'Gym & Fitness', t: 'expense', ac: 'Health' },
  { id: 'etf', l: 'Shares & ETFs', t: 'asset', ac: 'Investments' },
  { id: 'hl', l: 'Home Loan', t: 'liability', ac: 'Non-Current Liabilities' },
];

describe('default layout', () => {
  it('groups sub-accounts under their parent and the rest by account group', () => {
    expect(defaultGroupOf(cats[1], cats)).toBe('Salary & Wages');
    expect(defaultGroupOf(cats[0], cats)).toBe('Salary & Wages');
    expect(defaultGroupOf(cats[3], cats)).toBe('Revenue');
    const groups = resolveLayout(null, plItems(cats), PL_SECTIONS);
    expect(groups.map(g => [g.section, g.title, g.keys])).toEqual([
      ['income', 'Revenue', ['int']],
      ['income', 'Salary & Wages', ['sw', 'vin', 'wow']],
      ['expense', 'Health', ['gym']],
      ['expense', 'Utilities', ['elec', 'net']],
    ]);
  });
  it('puts bank accounts in sensible balance sheet groups', () => {
    const groups = resolveLayout(null, bsItems(cats, [{ id: 'b', name: 'Everyday', type: 'checking' }, { id: 'v', name: 'Visa', type: 'credit_card' }]), BS_SECTIONS);
    expect(groups.map(g => [g.section, g.title])).toEqual([
      ['asset', 'Cash & Bank'], ['asset', 'Investments'], ['liability', 'Credit Cards'], ['liability', 'Non-Current Liabilities'],
    ]);
  });
});

describe('saved layout', () => {
  const saved = { groups: [
    { id: 'jobs', title: 'Wages', section: 'income', keys: ['wow', 'vin', 'gone', 'vin'] },
    { id: 'bills', title: 'Bills', section: 'expense', keys: ['net', 'elec', 'int'] },
  ] };
  it('keeps the saved order, drops unknown or misplaced accounts, and places new ones', () => {
    const groups = resolveLayout(saved, plItems(cats), PL_SECTIONS);
    expect(groups.map(g => [g.title, g.keys])).toEqual([
      ['Wages', ['wow', 'vin']],
      ['Revenue', ['int']],
      ['Salary & Wages', ['sw']],
      ['Bills', ['net', 'elec']],
      ['Health', ['gym']],
    ]);
  });
  it('saves without empty groups', () => {
    expect(layoutToSave([{ id: 'a', title: ' A ', section: 'income', keys: ['x'] }, { id: 'b', title: 'B', section: 'income', keys: [] }]))
      .toEqual({ groups: [{ id: 'a', title: 'A', section: 'income', keys: ['x'] }] });
  });
  it('prints groups with figures, a lone same-named account as a plain line', () => {
    const groups = [
      { id: 'a', title: 'Utilities', section: 'expense', keys: ['elec', 'net'] },
      { id: 'b', title: 'Gym & Fitness', section: 'expense', keys: ['gym'] },
      { id: 'c', title: 'Empty', section: 'expense', keys: ['zzz'] },
    ];
    const rows = new Map([['elec', { name: 'Electricity' }], ['gym', { name: 'Gym & Fitness' }]]);
    expect(sectionBlocks(groups, 'expense', rows).map(b => [b.group.title, b.rows.length, b.plain])).toEqual([['Utilities', 1, false], ['Gym & Fitness', 1, true]]);
  });
});
