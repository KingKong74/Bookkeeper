import { describe, it, expect } from 'vitest';
import { plItems, bsItems, resolveLayout, moveLayoutItem, insertLayoutItem, layoutToSave, sectionBlocks, PL_SECTIONS, BS_SECTIONS, defaultGroupOf } from '../views/Reports/reportLayout';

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

describe('moving layout items', () => {
  const groups = [
    { id: 'health', section: 'expense', keys: ['gym'] },
    { id: 'utilities', section: 'expense', keys: ['elec', 'net'] },
    { id: 'empty', section: 'expense', keys: [] },
    { id: 'revenue', section: 'income', keys: ['int'] },
  ];

  it('places headings before or after another heading within their section', () => {
    const after = moveLayoutItem(groups, { groupId: 'health' }, { groupId: 'utilities', after: true });
    expect(after.map(group => group.id)).toEqual(['utilities', 'health', 'empty', 'revenue']);
    expect(moveLayoutItem(after, { groupId: 'health' }, { groupId: 'utilities', after: false })).toEqual(groups);
  });

  it('reorders accounts and inserts them into other headings, including empty headings', () => {
    const reordered = moveLayoutItem(groups, { groupId: 'utilities', key: 'elec' },
      { groupId: 'utilities', key: 'net', after: true });
    expect(reordered[1].keys).toEqual(['net', 'elec']);

    const inserted = moveLayoutItem(groups, { groupId: 'health', key: 'gym' },
      { groupId: 'utilities', key: 'net', after: false });
    expect(inserted.map(group => group.keys)).toEqual([[], ['elec', 'gym', 'net'], [], ['int']]);

    const moved = moveLayoutItem(inserted, { groupId: 'utilities', key: 'gym' }, { groupId: 'empty' });
    expect(moved.map(group => group.keys)).toEqual([[], ['elec', 'net'], ['gym'], ['int']]);
    expect(groups[0].keys).toEqual(['gym']);
  });

  it('rejects cross-section moves and dropping an account on itself', () => {
    expect(moveLayoutItem(groups, { groupId: 'health' }, { groupId: 'revenue' })).toBe(groups);
    expect(moveLayoutItem(groups, { groupId: 'health', key: 'gym' }, { groupId: 'revenue' })).toBe(groups);
    const gym = { groupId: 'health', key: 'gym' };
    expect(moveLayoutItem(groups, gym, gym)).toBe(groups);
  });
});

describe('headings and added items', () => {
  const groups = [
    { id: 'utilities', title: 'Utilities', section: 'expense', keys: ['elec', 'net'] },
    { id: 'health', title: 'Health', section: 'expense', keys: ['gym'] },
    { id: 'revenue', title: 'Revenue', section: 'income', keys: ['int'] },
  ];

  it('inserts a group or heading at the end of its section, or after a given item', () => {
    const { groups: withGroup, id } = insertLayoutItem(groups, 'expense', 'group');
    expect(withGroup.map(g => g.id)).toEqual(['utilities', 'health', id, 'revenue']);
    expect(withGroup[2]).toEqual({ id, title: 'New group', section: 'expense', keys: [] });
    const { groups: withHeading, id: headingId } = insertLayoutItem(withGroup, 'expense', 'heading', 'utilities');
    expect(headingId).not.toBe(id);
    expect(withHeading[1]).toMatchObject({ id: headingId, kind: 'heading', keys: [] });
  });

  it('keeps headings through save and resolve, and never puts accounts in them', () => {
    const living = { id: 'living', title: ' Living costs ', section: 'expense', keys: [], kind: 'heading' };
    const saved = layoutToSave([living, ...groups, { id: 'blank', title: '  ', section: 'expense', keys: [], kind: 'heading' }]);
    expect(saved.groups[0]).toEqual({ id: 'living', title: 'Living costs', section: 'expense', keys: [], kind: 'heading' });
    expect(saved.groups.some(g => g.id === 'blank')).toBe(false);
    const resolved = resolveLayout({ groups: [{ ...saved.groups[0], keys: ['gym'] }] }, plItems(cats), PL_SECTIONS);
    expect(resolved.find(g => g.id === 'living')).toMatchObject({ kind: 'heading', keys: [] });
    expect(moveLayoutItem([living, ...groups], { groupId: 'health', key: 'gym' }, { groupId: 'living' }).find(g => g.id === 'living').keys).toEqual([]);
  });

  it('prints a heading only when a group with figures follows it', () => {
    const layout = [
      { id: 'h1', title: 'Living', section: 'expense', keys: [], kind: 'heading' },
      ...groups,
      { id: 'h2', title: 'Unused', section: 'expense', keys: [], kind: 'heading' },
    ];
    const rows = new Map([['elec', { key: 'elec', name: 'Electricity' }]]);
    expect(sectionBlocks(layout, 'expense', rows).map(b => b.group.id)).toEqual(['h1', 'utilities']);
  });
});
