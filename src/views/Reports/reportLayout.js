/**
 * views/Reports/reportLayout.js
 * Editable report layouts. Accounts sit directly under their section (Income, Expenses, Assets…)
 * unless the owner puts them in a group, which prints with a subtotal (e.g. Motor Vehicle).
 * Ungrouped accounts and groups start A–Z, with optional saved ordering per section. Members
 * inside a group stay alphabetical. Layouts are saved per organisation in reportLayouts,
 * where each report stores its groups, title and order. Each section
 * also has a { kind: 'loose' } entry listing the accounts deliberately left ungrouped.
 * Pure: no React.
 */

export const PL_SECTIONS = [['income', 'Income'], ['expense', 'Expenses'], ['tax', 'Income Tax']];

/** Income tax isn't an ordinary expense: the P&L shows it after the profit before tax. */
export const isIncomeTax = cat => cat?.t === 'expense' && /\b(income tax|payg|medicare levy)\b/i.test(cat.l || '');
export const BS_SECTIONS = [['asset', 'Assets'], ['liability', 'Liabilities'], ['equity', 'Equity']];

const norm = text => String(text || '').trim().toLowerCase();
const slug = text => norm(text).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'group';

/**
 * The group an account starts in on the Balance Sheet: its parent (sub-accounts), itself if it is
 * a parent, otherwise its account group. P&L accounts start ungrouped.
 */
export function defaultGroupOf(cat, cats) {
  if (cat.parent_id) {
    const parent = cats.find(c => c.id === cat.parent_id);
    if (parent) return parent.l;
  }
  if (cats.some(c => c.parent_id === cat.id && c.is_active !== false)) return cat.l;
  return cat.ac || 'Other';
}

const BANK_GROUPS = { checking: 'Cash & Bank', savings: 'Cash & Bank', investment: 'Investments', credit_card: 'Credit Cards', loan: 'Loans' };

/** Items for the P&L: income and expense accounts. */
export function plItems(cats) {
  return cats.filter(c => c.t === 'income' || c.t === 'expense')
    .map(c => ({ key: c.id, name: c.l, section: isIncomeTax(c) ? 'tax' : c.t, group: null, active: c.is_active !== false }));
}

/** Items for the Balance Sheet: bank accounts and asset, liability and equity accounts. */
export function bsItems(cats, banks) {
  const bankItems = (banks || []).map(b => {
    const owed = b.type === 'credit_card' || b.type === 'loan';
    return { key: `bank:${b.id}`, name: b.name, section: owed ? 'liability' : 'asset', group: BANK_GROUPS[b.type] || 'Cash & Bank', active: true };
  });
  const catItems = cats.filter(c => ['asset', 'liability', 'equity'].includes(c.t))
    .map(c => ({ key: `cat:${c.id}`, name: c.l, section: c.t, group: defaultGroupOf(c, cats), active: c.is_active !== false }));
  return [...bankItems, ...catItems];
}

export const looseId = section => `loose-${section}`;
const byName = (a, b) => norm(a).localeCompare(norm(b), 'en-AU', { numeric: true });

/**
 * The layout to show: the saved groups (unknown or misplaced accounts dropped, each account once)
 * and each section's ungrouped accounts. An account not yet placed goes to its default group
 * (made if missing) or, with none, stays ungrouped.
 */
export function resolveLayout(saved, items, sections) {
  const order = sections.map(([id]) => id);
  const byKey = new Map(items.map(item => [item.key, item]));
  const placed = new Set();
  const groups = [];
  const loose = Object.fromEntries(order.map(section => [section, { id: looseId(section), kind: 'loose', title: '', section, keys: [] }]));
  for (const g of saved?.groups || []) {
    if (!order.includes(g.section) || g.kind === 'heading') continue;
    const keys = [];
    for (const k of g.keys || []) {
      if (byKey.get(k)?.section !== g.section || placed.has(k)) continue;
      placed.add(k);
      keys.push(k);
    }
    if (g.kind === 'loose') loose[g.section].keys.push(...keys);
    else groups.push({ id: g.id || `g-${slug(g.title)}`, title: g.title || 'Untitled', section: g.section, keys });
  }
  for (const item of items.filter(item => !placed.has(item.key))) {
    if (!item.group) { loose[item.section].keys.push(item.key); continue; }
    let group = groups.find(g => g.section === item.section && norm(g.title) === norm(item.group));
    if (!group) {
      let id = `g-${item.section}-${slug(item.group)}`;
      while (groups.some(g => g.id === id)) id += '-x';
      group = { id, title: item.group, section: item.section, keys: [] };
      groups.push(group);
    }
    group.keys.push(item.key);
  }
  return order.flatMap(section => [loose[section], ...groups.filter(g => g.section === section)]);
}

/** Move an account into a group, or out of one (to its section's loose list). */
export function assignAccount(groups, key, toId) {
  const from = groups.find(g => g.keys.includes(key));
  const to = groups.find(g => g.id === toId);
  if (!from || !to || from === to || from.section !== to.section) return groups;
  return groups.map(g => {
    if (g === from) return { ...g, keys: g.keys.filter(k => k !== key) };
    if (g === to) return { ...g, keys: [...g.keys, key] };
    return g;
  });
}

/** A new empty group in a section, with an id nothing else has. */
export function addLayoutGroup(groups, section, title = 'New group') {
  let n = groups.length + 1;
  while (groups.some(g => g.id === `new-${section}-${n}`)) n += 1;
  const id = `new-${section}-${n}`;
  return { groups: [...groups, { id, title, section, keys: [] }], id };
}

/** Remove a group; its accounts go back to the section. */
export function removeLayoutGroup(groups, id) {
  const group = groups.find(g => g.id === id);
  if (!group || group.kind === 'loose') return groups;
  return groups.filter(g => g !== group).map(g => (g.id === looseId(group.section) ? { ...g, keys: [...g.keys, ...group.keys] } : g));
}

/** What to save: titles trimmed, empty groups dropped, each section's ungrouped accounts kept. */
export function layoutToSave(groups) {
  return { groups: groups.filter(g => g.kind === 'loose' || g.keys.length).map(g => (g.kind === 'loose'
    ? { id: g.id, kind: 'loose', section: g.section, keys: [...g.keys] }
    : { id: g.id, title: g.title.trim() || 'Untitled', section: g.section, keys: [...g.keys] })) };
}

/**
 * The section's entries in saved order or A–Z, for the editor or the report: ungrouped accounts as { key, name }
 * and groups as { group, keys } (their accounts A–Z). `names` maps account key → name; keys
 * without a name are left out. Unordered entries follow the saved entries alphabetically.
 */
export function sectionEntries(groups, section, names, titleOf = g => g.title, order = []) {
  const sortKeys = keys => keys.filter(k => names.has(k)).sort((a, b) => byName(names.get(a), names.get(b)));
  const entries = [];
  for (const g of groups.filter(g => g.section === section)) {
    if (g.kind === 'loose') entries.push(...sortKeys(g.keys).map(key => ({ key, name: names.get(key) })));
    else entries.push({ group: g, keys: sortKeys(g.keys), name: titleOf(g) });
  }
  const rank = new Map(order.map((key, index) => [key, index]));
  return entries.sort((a, b) =>
    (rank.get(entryKey(a)) ?? order.length) - (rank.get(entryKey(b)) ?? order.length) || byName(a.name, b.name));

}

/**
 * Rows to print for a section, A–Z: an ungrouped account as a plain line; a group with figures as
 * a block with a subtotal, or a plain line when it holds one account of the same name.
 */
export const entryKey = entry => entry.group ? `group:${entry.group.id}` : `account:${entry.key}`;

export function sectionBlocks(groups, section, rowsByKey, order) {
  const names = new Map([...rowsByKey].map(([key, row]) => [key, row.name]));
  return sectionEntries(groups, section, names, undefined, order).map(entry => {
    if (!entry.group) return { group: { id: entry.key, title: entry.name }, rows: [rowsByKey.get(entry.key)], plain: true };
    const rows = entry.keys.map(k => rowsByKey.get(k));
    return { group: entry.group, rows, plain: rows.length === 1 && norm(rows[0].name) === norm(entry.group.title) };
  }).filter(block => block.rows.length);
}
