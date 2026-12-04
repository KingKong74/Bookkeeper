/**
 * views/Reports/reportLayout.js
 * Editable report layouts: the P&L and Balance Sheet group accounts under headings with
 * subtotals, instead of relying on sub-accounts in the chart. Saved per organisation in
 * organisations.settings.reportLayouts = { pl: { groups }, bs: { groups } }, where a group is
 * { id, title, section, keys } and keys are account keys in display order.
 * Pure: no React.
 */

export const PL_SECTIONS = [['income', 'Income'], ['expense', 'Expenses']];
export const BS_SECTIONS = [['asset', 'Assets'], ['liability', 'Liabilities'], ['equity', 'Equity']];

const norm = text => String(text || '').trim().toLowerCase();
const slug = text => norm(text).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'group';

/**
 * The heading an account starts under: its parent (sub-accounts), itself if it is a parent,
 * otherwise its account group.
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
    .map(c => ({ key: c.id, name: c.l, section: c.t, group: defaultGroupOf(c, cats), active: c.is_active !== false }));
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

/**
 * The layout to show: the saved groups (unknown accounts dropped, each account once), then every
 * account not yet placed, under the group with its default heading (made if missing).
 */
export function resolveLayout(saved, items, sections) {
  const order = sections.map(([id]) => id);
  const byKey = new Map(items.map(item => [item.key, item]));
  const placed = new Set();
  const groups = [];
  for (const g of saved?.groups || []) {
    if (!order.includes(g.section)) continue;
    const keys = [];
    for (const k of g.keys || []) {
      if (byKey.get(k)?.section !== g.section || placed.has(k)) continue;
      placed.add(k);
      keys.push(k);
    }
    groups.push({ id: g.id || `g-${slug(g.title)}`, title: g.title || 'Untitled', section: g.section, keys });
  }
  const fresh = items.filter(item => !placed.has(item.key))
    .sort((a, b) => norm(a.group).localeCompare(norm(b.group)) || norm(a.name).localeCompare(norm(b.name)));
  for (const item of fresh) {
    let group = groups.find(g => g.section === item.section && norm(g.title) === norm(item.group));
    if (!group) {
      let id = `g-${item.section}-${slug(item.group)}`;
      while (groups.some(g => g.id === id)) id += '-x';
      group = { id, title: item.group, section: item.section, keys: [] };
      groups.push(group);
    }
    group.keys.push(item.key);
  }
  // Sections in statement order; groups keep their saved (or first-seen) order within each.
  return order.flatMap(section => groups.filter(g => g.section === section));
}

/** What to save: titles trimmed, empty groups dropped. */
export function layoutToSave(groups) {
  return { groups: groups.filter(g => g.keys.length).map(g => ({ id: g.id, title: g.title.trim() || 'Untitled', section: g.section, keys: [...g.keys] })) };
}

/**
 * Rows to print for a section: each group with its accounts that have a figure, in order.
 * A group holding one account of the same name prints as a plain line.
 */
export function sectionBlocks(groups, section, rowsByKey) {
  return groups.filter(g => g.section === section).map(g => {
    const rows = g.keys.map(k => rowsByKey.get(k)).filter(Boolean);
    return { group: g, rows, plain: rows.length === 1 && norm(rows[0].name) === norm(g.title) };
  }).filter(block => block.rows.length);
}
