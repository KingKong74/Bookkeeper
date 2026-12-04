/**
 * views/Reports/reportPeriods.js
 * Date ranges, comparison columns and Xero-style section grouping for the reports.
 * Pure: no React.
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = MONTHS.map(m => m.slice(0, 3));

const pad = n => String(n).padStart(2, '0');
export const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;          // m is 0-based
const parts = s => { const [y, m, d] = s.split('-').map(Number); return [y, m - 1, d]; };
const daysIn = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const endOfMonth = (y, m) => iso(y, m, daysIn(y, m));
const isMonthEnd = s => { const [y, m, d] = parts(s); return d === daysIn(y, m); };

/** Add whole months, keeping month-ends at month-end and clamping (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(s, n, keepEnd = isMonthEnd(s)) {
  const [y, m, d] = parts(s);
  const total = y * 12 + m + n;
  const ny = Math.floor(total / 12), nm = ((total % 12) + 12) % 12;
  return iso(ny, nm, keepEnd ? daysIn(ny, nm) : Math.min(d, daysIn(ny, nm)));
}
export function addDays(s, n) {
  const [y, m, d] = parts(s);
  const t = new Date(Date.UTC(y, m, d + n));
  return iso(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
}
const dayCount = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;

/** Whole calendar months from the 1st to a month-end: how many, else null. */
function wholeMonths(from, to) {
  const [fy, fm, fd] = parts(from), [ty, tm] = parts(to);
  if (fd !== 1 || !isMonthEnd(to)) return null;
  const n = (ty * 12 + tm) - (fy * 12 + fm) + 1;
  return n > 0 ? n : null;
}

// ── Presets ──────────────────────────────────────────────────────────────────

export function presetRanges(today = new Date()) {
  const y = today.getFullYear(), m = today.getMonth();
  const todayIso = iso(y, m, today.getDate());
  const fy = m >= 6 ? y : y - 1;                       // Australian FY starts 1 July
  const q = Math.floor(m / 3) * 3;
  const lastMonth = addMonths(iso(y, m, 1), -1, false);
  const [lmy, lmm] = parts(lastMonth);
  const lastQ = addMonths(iso(y, q, 1), -3, false);
  const [lqy, lqm] = parts(lastQ);
  return [
    { id: 'this-month', label: 'This month', from: iso(y, m, 1), to: endOfMonth(y, m) },
    { id: 'this-quarter', label: 'This quarter', from: iso(y, q, 1), to: endOfMonth(y, q + 2) },
    { id: 'this-fy', label: 'This financial year', from: iso(fy, 6, 1), to: iso(fy + 1, 5, 30) },
    { id: 'last-month', label: 'Last month', from: lastMonth, to: endOfMonth(lmy, lmm) },
    { id: 'last-quarter', label: 'Last quarter', from: lastQ, to: endOfMonth(lqy, lqm + 2) },
    { id: 'last-fy', label: 'Last financial year', from: iso(fy - 1, 6, 1), to: iso(fy, 5, 30) },
    { id: 'month-to-date', label: 'Month to date', from: iso(y, m, 1), to: todayIso },
    { id: 'fy-to-date', label: 'Financial year to date', from: iso(fy, 6, 1), to: todayIso },
  ];
}

export function presetLabel(from, to, today = new Date()) {
  return presetRanges(today).find(p => p.from === from && p.to === to)?.label ?? 'Custom';
}

// ── Comparison ───────────────────────────────────────────────────────────────

export const COMPARE_OPTIONS = [
  ['none', 'None'],
  ['period-1', 'Compare with 1 period'], ['period-2', 'Compare with 2 periods'], ['period-3', 'Compare with 3 periods'],
  ['year-1', 'Compare with 1 year'], ['year-2', 'Compare with 2 years'], ['year-3', 'Compare with 3 years'],
];

/** Older stored values ('prior', 'year') map onto the new ones. */
export function normaliseCompare(value) {
  if (value === 'prior') return 'period-1';
  if (value === 'year') return 'year-1';
  return COMPARE_OPTIONS.some(([v]) => v === value) ? value : 'none';
}

/** The report's columns: the chosen range, then each comparison, newest first. */
export function buildPeriods(from, to, compare) {
  const columns = [{ from, to }];
  const [kind, count] = normaliseCompare(compare).split('-');
  const n = Number(count) || 0;
  const months = wholeMonths(from, to);
  for (let k = 1; k <= n; k++) {
    if (kind === 'year') {
      columns.push({ from: addMonths(from, -12 * k, false), to: addMonths(to, -12 * k) });
    } else if (months) {
      columns.push({ from: addMonths(from, -months * k, false), to: addMonths(to, -months * k, true) });
    } else {
      const days = dayCount(from, to);
      columns.push({ from: addDays(from, -days * k), to: addDays(to, -days * k) });
    }
  }
  return columns.map(c => ({ ...c, label: columnLabel(c.from, c.to) }));
}

/** Short heading for a column: "2026" for a financial year, "Jun 2026", "Apr–Jun 2026", or the dates. */
export function columnLabel(from, to) {
  const [fy, fm, fd] = parts(from), [ty, tm] = parts(to);
  if (fd === 1 && fm === 6 && tm === 5 && ty === fy + 1 && isMonthEnd(to)) return String(ty);
  if (wholeMonths(from, to)) {
    if (fy === ty && fm === tm) return `${SHORT[fm]} ${fy}`;
    if (fy === ty) return `${SHORT[fm]}–${SHORT[tm]} ${ty}`;
    return `${SHORT[fm]} ${fy}–${SHORT[tm]} ${ty}`;
  }
  return `${shortDate(from)} – ${shortDate(to)}`;
}

export const shortDate = s => { const [y, m, d] = parts(s); return `${d} ${SHORT[m]} ${y}`; };
export const longDate = s => { const [y, m, d] = parts(s); return `${d} ${MONTHS[m]} ${y}`; };
export const rangeText = (from, to) => `${longDate(from)} to ${longDate(to)}`;

/** First day of the Australian financial year containing a date. */
export function fyStartOf(s) {
  const [y, m] = parts(s);
  return iso(m >= 6 ? y : y - 1, 6, 1);
}

// ── Numbers ──────────────────────────────────────────────────────────────────

/** Report figures: 1,234.56; negatives in brackets; zero as a dash. */
export function figure(n) {
  if (n == null || Math.abs(n) < 0.005) return '-';
  const text = Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return n < 0 ? `(${text})` : text;
}

// ── Sections ─────────────────────────────────────────────────────────────────

const has = (text, pattern) => pattern.test(String(text || '').toLowerCase());

/**
 * Where an account sits on the Balance Sheet. Bank accounts: cash and cards are current,
 * loans non-current. Chart accounts by their group and name.
 */
export function bsSection(line) {
  const words = `${line.ac ?? ''} ${line.account_group ?? ''} ${line.l ?? line.name ?? ''}`;
  if (line.bankType) {
    if (line.bankType === 'loan') return 'liability-noncurrent';
    if (line.bankType === 'credit_card') return 'liability-current';
    if (line.bankType === 'investment') return 'asset-noncurrent';
    return 'asset-current';
  }
  if (line.t === 'asset') {
    if (has(words, /non[- ]?current/)) return 'asset-noncurrent';
    if (has(words, /fixed|plant|equipment|property|vehicle|depreciation|building|land|furniture|fit[- ]?out|computer equipment/)) return 'asset-fixed';
    if (has(words, /invest|superannuation|shares|etf|long[- ]term|loan to|formation|borrowing/)) return 'asset-noncurrent';
    return 'asset-current';
  }
  if (line.t === 'liability') {
    if (has(words, /non[- ]?current/)) return 'liability-noncurrent';
    if (has(words, /\bcurrent/)) return 'liability-current';
    if (has(words, /mortgage|home loan|long[- ]term|hecs|\bhelp\b|\bloan/)) return 'liability-noncurrent';
    return 'liability-current';
  }
  return 'equity';
}

export const BS_SECTIONS = {
  'asset-current': 'Current Assets',
  'asset-fixed': 'Fixed Assets',
  'asset-noncurrent': 'Non-current Assets',
  'liability-current': 'Current Liabilities',
  'liability-noncurrent': 'Non-current Liabilities',
};

/** Where an account sits on the Profit & Loss. */
export function plSection(cat) {
  const words = `${cat.ac ?? ''} ${cat.l ?? ''}`;
  if (cat.t === 'income') {
    return has(words, /other income|interest|dividend|distribution|gain on|gambling|reimburse|rental|sundry/) ? 'other-income' : 'trading-income';
  }
  return has(words, /cost of (sales|goods)|\bcogs\b|direct cost|purchases|freight in|subcontract/) ? 'cost-of-sales' : 'operating-expenses';
}

/** "Parent - Child" for a sub-account, as the reports print it. */
export function accountName(cat, catMap) {
  const parent = cat?.parent_id ? catMap[cat.parent_id] : null;
  return parent ? `${parent.l} - ${cat.l}` : (cat?.l ?? cat?.name ?? '');
}
