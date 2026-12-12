/**
 * utils/codexReport.js — the Auto-categorise report ("Codex allocates, you review").
 *
 * Pure: turns codex_allocations rows (each with its transaction joined) plus the app's
 * categories, transactions and rules into the report's sections. A row's CURRENT category is
 * its transaction's category_id, so a move made on any screen shows here.
 */

export const FLAG_LABELS = {
  transfer_refund: 'Transfer or refund',
  unusual: 'Unusual amount',
  uncertain: 'Unclear',
  rule_conflict: 'Rule conflict',
};

export const CONFIDENT = 90;
const DAY = 864e5;

const time = value => (value ? new Date(value).getTime() : 0);
const lower = value => String(value || '').toLowerCase();

/** The window the report covers: since the last "Mark as reviewed", else the last 30 days. */
export function reportSince(lastReviewedAt, now = Date.now()) {
  return lastReviewedAt ? time(lastReviewedAt) : now - 30 * DAY;
}

export function isOpenFlag(row) {
  return row.method === 'flagged' && !row.flag_dismissed && !row.reviewed_at && !row.corrected_to;
}

export function buildCodexReport({ rows = [], cats = [], txns = [], rules = [], since = 0, now = Date.now() }) {
  const catById = new Map(cats.map(c => [c.id, c]));
  const current = row => row.transactions?.category_id ?? null;
  const amount = row => Number(row.transactions?.amount) || 0;
  const date = row => row.transactions?.date || '';
  const resolved = row => Boolean(row.reviewed_at || row.corrected_to);
  const byDate = (a, b) => date(a).localeCompare(date(b)) || a.id.localeCompare(b.id);

  const fresh = rows.filter(row => time(row.allocated_at) > since);
  const counts = {
    rule: fresh.filter(row => row.method === 'rule').length,
    codex: fresh.filter(row => row.method === 'codex').length,
    flagged: fresh.filter(row => row.method === 'flagged').length,
  };

  // Keep unresolved flags visible even when they predate the report window.
  const flagged = rows
    .filter(isOpenFlag)
    .sort(byDate);

  // Codex judgement: lowest confidence first; the confident tail is only counted.
  // Checked ("Looks right") or moved rows are done: only what is left to review is listed.
  const judged = fresh.filter(row => row.method === 'codex' && !resolved(row))
    .sort((a, b) => (a.confidence ?? -1) - (b.confidence ?? -1) || byDate(a, b));
  const judgement = judged.filter(row => row.confidence == null || row.confidence < CONFIDENT);
  const confidentCount = judged.length - judgement.length;

  // Applied by saved rules, one group per rule.
  const groups = new Map();
  for (const row of fresh.filter(r => r.method === 'rule' && !resolved(r))) {
    const key = lower(row.rule_keyword) || '(rule)';
    if (!groups.has(key)) groups.set(key, { keyword: row.rule_keyword || 'Saved rule', categoryId: current(row) ?? row.category_id, total: 0, rows: [] });
    const group = groups.get(key);
    group.total += amount(row);
    group.rows.push(row);
  }
  const ruleGroups = [...groups.values()]
    .map(group => ({ ...group, rows: group.rows.sort((a, b) => byDate(b, a)) }))
    .sort((a, b) => b.rows.length - a.rows.length || Math.abs(b.total) - Math.abs(a.total));

  // Money: where this window's allocations went.
  const typeOf = row => catById.get(current(row))?.t;
  let out = 0, income = 0;
  const transfers = [];
  const spend = new Map();
  for (const row of fresh) {
    const type = typeOf(row);
    if (!type) continue;
    const value = amount(row);
    if (type === 'expense') {
      out -= value;
      const id = current(row);
      if (!spend.has(id)) spend.set(id, { id, label: catById.get(id).l, col: catById.get(id).col, count: 0, total: 0 });
      const entry = spend.get(id);
      entry.count += 1;
      entry.total -= value;
    } else if (type === 'income') {
      income += value;
    } else {
      transfers.push(value);
    }
  }
  const whereItWent = [...spend.values()].filter(entry => entry.total > 0.005).sort((a, b) => b.total - a.total);

  // Accuracy: of the last 30 days' applied categories, how many are still where Codex put them.
  const recent = rows.filter(row => row.category_id && time(row.allocated_at) > now - 30 * DAY);
  const kept = recent.filter(row => !row.corrected_to).length;
  const accuracy = recent.length ? { pct: (kept / recent.length) * 100, kept, total: recent.length } : null;

  // Rule proposals, one per keyword → category, unless a saved rule already has that keyword.
  const ruleKeywords = new Set(rules.map(rule => lower(rule.keyword)).filter(Boolean));
  const proposals = new Map();
  for (const row of rows) {
    const proposal = row.proposal;
    if (row.rule_dismissed || !proposal?.keyword || !catById.has(proposal.category_id)) continue;
    const keyword = lower(proposal.keyword);
    if (ruleKeywords.has(keyword)) continue;
    const key = `${keyword}|${proposal.category_id}`;
    if (!proposals.has(key)) proposals.set(key, { key, keyword, categoryId: proposal.category_id, note: '', rowIds: [] });
    const entry = proposals.get(key);
    entry.rowIds.push(row.id);
    if (!entry.note && proposal.note) entry.note = proposal.note;
  }
  const ruleProposals = [...proposals.values()].map(proposal => {
    const matching = txns.filter(t => lower(t.desc ?? t.description).includes(proposal.keyword));
    const moves = rows
      .filter(row => row.corrected_to === proposal.categoryId && lower(row.transactions?.description).includes(proposal.keyword))
      .map(row => ({ id: row.id, at: row.corrected_at, from: row.category_id, to: row.corrected_to }))
      .sort((a, b) => time(a.at) - time(b.at));
    return {
      ...proposal,
      wouldMatch: matching.length,
      agree: matching.filter(t => (t.cat ?? t.category_id) === proposal.categoryId).length,
      moves,
    };
  }).sort((a, b) => b.wouldMatch - a.wouldMatch || a.keyword.localeCompare(b.keyword));

  // New accounts Codex suggests, one per label and type, unless that account now exists.
  const existing = new Set(cats.filter(c => c.is_active !== false).map(c => lower(c.l ?? c.label).trim()));
  const accounts = new Map();
  for (const row of rows) {
    const proposal = row.account_proposal;
    if (row.account_dismissed || !proposal?.label || !proposal.type || existing.has(lower(proposal.label).trim())) continue;
    const key = `${lower(proposal.label).trim()}|${proposal.type}`;
    if (!accounts.has(key)) accounts.set(key, { key, label: proposal.label, type: proposal.type, note: '', rows: [], rowIds: [], total: 0 });
    const entry = accounts.get(key);
    entry.rows.push(row);
    entry.rowIds.push(row.id);
    entry.total += amount(row);
    if (!entry.note && proposal.note) entry.note = proposal.note;
  }
  const accountProposals = [...accounts.values()].map(entry => ({
    ...entry,
    from: [...new Set(entry.rows.map(current).filter(Boolean))],
  })).sort((a, b) => b.rows.length - a.rows.length || a.label.localeCompare(b.label));

  // What Codex has learned: transactions the owner moved after they were allocated.
  const learned = rows.filter(row => row.corrected_to)
    .sort((a, b) => time(b.corrected_at) - time(a.corrected_at));

  return {
    total: fresh.length,
    counts,
    flagged,
    judgement,
    confidentCount,
    ruleGroups,
    ruleCount: groups.size,
    money: { out, income, transfers, categories: spend.size },
    whereItWent,
    accuracy,
    proposals: ruleProposals,
    accountProposals,
    learned,
    toReview: rows.filter(row => !row.flag_dismissed && !row.reviewed_at && (time(row.allocated_at) > since || row.method === 'flagged')).map(row => row.id),
  };
}
