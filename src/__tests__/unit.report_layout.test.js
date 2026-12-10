import { describe, it, expect } from 'vitest';
import { plItems, bsItems, resolveLayout, assignAccount, addLayoutGroup, removeLayoutGroup, layoutToSave, sectionBlocks, sectionEntries, PL_SECTIONS, BS_SECTIONS, defaultGroupOf, isIncomeTax } from '../views/Reports/reportLayout';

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

const plNames = new Map(plItems(cats).map(item => [item.key, item.name]));
const view = (groups, section) => sectionEntries(groups, section, plNames)
  .map(entry => entry.group ? `${entry.group.title}: ${entry.keys.map(k => plNames.get(k)).join(', ')}` : entry.name);

describe('default layout', () => {
  it('lists P&L accounts directly under their section, A–Z, with no groups', () => {
    expect(defaultGroupOf(cats[1], cats)).toBe('Salary & Wages');
    const groups = resolveLayout(null, plItems(cats), PL_SECTIONS);
    expect(groups.filter(g => g.kind !== 'loose')).toEqual([]);
    expect(view(groups, 'income')).toEqual(['Interest Received', 'Salary & Wages', 'Vincents', 'Woolworths Ltd']);
    expect(view(groups, 'expense')).toEqual(['Electricity', 'Gym & Fitness', 'Internet']);
  });
  it('puts bank accounts in sensible balance sheet groups', () => {
    const groups = resolveLayout(null, bsItems(cats, [{ id: 'b', name: 'Everyday', type: 'checking' }, { id: 'v', name: 'Visa', type: 'credit_card' }]), BS_SECTIONS);
    expect(groups.filter(g => g.kind !== 'loose').map(g => [g.section, g.title])).toEqual([
      ['asset', 'Cash & Bank'], ['asset', 'Investments'], ['liability', 'Credit Cards'], ['liability', 'Non-Current Liabilities'],
    ]);
  });
});

describe('saved layout', () => {
  const saved = { groups: [
    { id: 'mv', title: 'Motor Vehicle', section: 'expense', keys: ['net', 'elec', 'int', 'gone', 'net'] },
    { id: 'jobs', title: 'Wages', section: 'income', keys: ['wow', 'vin'] },
  ] };
  it('drops unknown or misplaced accounts and slots groups A–Z among ungrouped accounts', () => {
    const groups = resolveLayout(saved, plItems(cats), PL_SECTIONS);
    expect(view(groups, 'expense')).toEqual(['Gym & Fitness', 'Motor Vehicle: Electricity, Internet']);
    expect(view(groups, 'income')).toEqual(['Interest Received', 'Salary & Wages', 'Wages: Vincents, Woolworths Ltd']);
  });
  it('remembers accounts deliberately ungrouped, even when they have a default group', () => {
    const items = bsItems(cats, [{ id: 'b', name: 'Everyday', type: 'checking' }]);
    const groups = resolveLayout(null, items, BS_SECTIONS);
    const ungrouped = assignAccount(groups, 'bank:b', 'loose-asset');
    const reloaded = resolveLayout(layoutToSave(ungrouped), items, BS_SECTIONS);
    expect(reloaded.find(g => g.id === 'loose-asset').keys).toEqual(['bank:b']);
    expect(reloaded.some(g => g.title === 'Cash & Bank')).toBe(false);
  });
  it('saves groups with accounts and each section\'s ungrouped list', () => {
    expect(layoutToSave([
      { id: 'loose-income', kind: 'loose', title: '', section: 'income', keys: ['int'] },
      { id: 'a', title: ' A ', section: 'income', keys: ['x'] },
      { id: 'b', title: 'B', section: 'income', keys: [] },
    ])).toEqual({ groups: [
      { id: 'loose-income', kind: 'loose', section: 'income', keys: ['int'] },
      { id: 'a', title: 'A', section: 'income', keys: ['x'] },
    ] });
  });
  it('applies saved row order to the editor and statement, with new accounts falling back to A–Z', () => {
    const groups = resolveLayout(saved, plItems(cats), PL_SECTIONS);
    const order = ['group:mv', 'account:removed'];
    const rows = new Map(['elec', 'gym', 'net'].map(key => [key, { name: plNames.get(key) }]));
    expect(sectionEntries(groups, 'expense', plNames, undefined, order).map(entry => entry.name))
      .toEqual(['Motor Vehicle', 'Gym & Fitness']);
    expect(sectionBlocks(groups, 'expense', rows, order).map(block => block.group.title))
      .toEqual(['Motor Vehicle', 'Gym & Fitness']);
  });
  it('prints A–Z: plain lines for ungrouped accounts, subtotalled groups, a lone same-named account plain', () => {
    const groups = [
      { id: 'loose-expense', kind: 'loose', section: 'expense', keys: ['net', 'zzz'] },
      { id: 'a', title: 'Utilities', section: 'expense', keys: ['elec'] },
      { id: 'b', title: 'Gym & Fitness', section: 'expense', keys: ['gym'] },
      { id: 'c', title: 'Empty', section: 'expense', keys: [] },
    ];
    const rows = new Map([['elec', { name: 'Electricity' }], ['gym', { name: 'Gym & Fitness' }], ['net', { name: 'Internet' }]]);
    expect(sectionBlocks(groups, 'expense', rows).map(b => [b.group.title, b.rows.length, b.plain]))
      .toEqual([['Gym & Fitness', 1, true], ['Internet', 1, true], ['Utilities', 1, false]]);
  });
});

describe('editing groups', () => {
  const start = () => resolveLayout(null, plItems(cats), PL_SECTIONS);

  it('adds a group, moves accounts in and back out, and keeps sections apart', () => {
    const { groups: added, id } = addLayoutGroup(start(), 'expense', 'Motor Vehicle');
    let groups = assignAccount(added, 'elec', id);
    expect(view(groups, 'expense')).toEqual(['Gym & Fitness', 'Internet', 'Motor Vehicle: Electricity']);
    expect(assignAccount(groups, 'int', id)).toBe(groups);
    groups = assignAccount(groups, 'elec', 'loose-expense');
    expect(view(groups, 'expense')).toEqual(['Electricity', 'Gym & Fitness', 'Internet', 'Motor Vehicle: ']);
  });

  it('removing a group returns its accounts to the section', () => {
    const { groups: added, id } = addLayoutGroup(start(), 'expense', 'Bills');
    const groups = removeLayoutGroup(assignAccount(assignAccount(added, 'elec', id), 'net', id), id);
    expect(groups.some(g => g.id === id)).toBe(false);
    expect(view(groups, 'expense')).toEqual(['Electricity', 'Gym & Fitness', 'Internet']);
    expect(removeLayoutGroup(groups, 'loose-expense')).toBe(groups);
  });
});

describe('income tax on the P&L', () => {
  it('puts income tax accounts in their own section after expenses', () => {
    const withTax = [...cats, { id: 'tax', l: 'Income Tax', t: 'expense', ac: 'Tax' }, { id: 'agent', l: 'Tax Agent Fees', t: 'expense', ac: 'Tax' }];
    expect(isIncomeTax(withTax.at(-2))).toBe(true);
    expect(isIncomeTax(withTax.at(-1))).toBe(false);
    expect(PL_SECTIONS.map(([id]) => id)).toEqual(['income', 'expense', 'tax']);
    const saved = { groups: [{ id: 'loose-expense', kind: 'loose', section: 'expense', keys: ['tax', 'gym'] }] };
    const groups = resolveLayout(saved, plItems(withTax), PL_SECTIONS);
    const names = new Map(plItems(withTax).map(item => [item.key, item.name]));
    expect(sectionEntries(groups, 'tax', names).map(e => e.name)).toEqual(['Income Tax']);
    expect(sectionEntries(groups, 'expense', names).map(e => e.name)).not.toContain('Income Tax');
  });
});
