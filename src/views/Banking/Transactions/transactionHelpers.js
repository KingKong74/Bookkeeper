/**
 * views/Banking/Transactions/transactionHelpers.js
 * Suppression store — localStorage-backed tracking of dismissed suggestions.
 */
export const SUPPRESS_THRESHOLD = 2;
export const SUPPRESS_KEY_PAYEE = 'ledger_suppressed_payee';
export const SUPPRESS_KEY_CAT   = 'ledger_suppressed_cat';

export function getSuppressed(k) {
  try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; }
}
export function recordSuppression(k, kw) {
  const s = getSuppressed(k);
  s[kw] = (s[kw] || 0) + 1;
  try { localStorage.setItem(k, JSON.stringify(s)); } catch {}
  return s[kw];
}
export function isSuppressed(k, kw) {
  return (getSuppressed(k)[kw] || 0) >= SUPPRESS_THRESHOLD;
}

// ── Display helpers ───────────────────────────────────────────────────────────
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

/** "2026-06-01" → "1 Jun" (adds a 2-digit year when not the current year). */
export function shortDate(iso, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return iso || '';
  const [, y, mo, d] = m;
  const base = `${parseInt(d, 10)} ${MON[parseInt(mo, 10) - 1]}`;
  return parseInt(y, 10) === now.getFullYear() ? base : `${base} ${y.slice(2)}`;
}

/** Split a money amount into whole dollars and cents for the stat strip. */
export function splitMoney(n) {
  const [whole, cents] = Math.abs(n).toFixed(2).split('.');
  return { whole: '$' + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ','), cents: '.' + cents };
}
