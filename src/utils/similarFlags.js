/**
 * utils/similarFlags.js — flagged allocations that look like one the owner has just confirmed:
 * the same merchant (description without reference numbers, dates and card digits), the same
 * account applied, and money moving the same way.
 */

const NOISE = new Set(['card', 'value', 'date', 'aus', 'au', 'nsw', 'vic', 'qld', 'wa', 'sa', 'tas', 'act', 'nt', 'pty', 'ltd', 'the', 'eftpos', 'visa', 'debit', 'purchase', 'pos', 'ref', 'receipt', 'tap', 'pay']);

/** "WOOLWORTHS 1234 SYDNEY AU Card xx1234 Value Date 01/02/2026" → "woolworths sydney". */
export function merchantKey(description) {
  const words = String(description || '').toLowerCase()
    .replace(/[^a-z0-9& ]+/g, ' ')
    .split(/\s+/)
    .filter(w => w && !/\d/.test(w) && w.length > 1 && !NOISE.has(w));
  return words.slice(0, 2).join(' ');
}

/** Other open flagged rows like `row` (same merchant, same account applied, same direction). */
export function similarFlagged(row, flagged) {
  const key = merchantKey(row.transactions?.description);
  const category = row.transactions?.category_id;
  const sign = Math.sign(Number(row.transactions?.amount) || 0);
  if (!key || !category) return [];
  return flagged.filter(other => other.id !== row.id
    && !other.flag_dismissed && !other.reviewed_at && !other.corrected_to
    && other.transactions?.category_id === category
    && Math.sign(Number(other.transactions?.amount) || 0) === sign
    && merchantKey(other.transactions?.description) === key);
}
