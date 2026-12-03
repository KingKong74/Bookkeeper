// Saved-rule matching for the Codex allocation worker. Same semantics as the app's
// runAutoCatRules (src/utils/helpers.js): keyword is a case-insensitive "contains" on the raw
// description; optional exact/min/max on the absolute amount; optional direction; rules are
// tried in their saved order and the first match wins. A rule with no category is skipped.
//
// When more than one rule matches and they disagree on the category, the first is still applied
// and the result is flagged as a rule conflict, so the owner sees it first.

const set = value => value !== undefined && value !== null && value !== '';

export function ruleMatches(rule, transaction) {
  if (!rule.keyword || !rule.categoryId) return false;
  const description = String(transaction.description || '').toLowerCase();
  if (!description.includes(String(rule.keyword).toLowerCase())) return false;
  const amount = Number(transaction.amount) || 0;
  const size = Math.abs(amount);
  if (set(rule.amount) && Math.abs(size - Number(rule.amount)) > 0.005) return false;
  if (set(rule.minimum) && size < Number(rule.minimum)) return false;
  if (set(rule.maximum) && size > Number(rule.maximum)) return false;
  if (rule.direction === 'in' && amount <= 0) return false;
  if (rule.direction === 'out' && amount >= 0) return false;
  return true;
}

/** A review for the transaction if a saved rule decides it, otherwise null. */
export function reviewByRule(transaction, rules, categories) {
  const known = new Map(categories.map(category => [category.id, category]));
  const matching = rules.filter(rule => known.has(rule.categoryId) && ruleMatches(rule, transaction));
  if (!matching.length) return null;
  const [first] = matching;
  const other = matching.find(rule => rule.categoryId !== first.categoryId);
  const label = rule => `${String(rule.keyword).toUpperCase()} → ${known.get(rule.categoryId).label}`;
  return {
    transaction_id: transaction.id,
    category_id: first.categoryId,
    method: 'rule',
    rule_keyword: first.keyword,
    confidence: null,
    review_flag: other ? 'rule_conflict' : 'none',
    reason: other ? `Two saved rules match: ${label(first)} and ${label(other)}. Applied the first.` : '',
    rule_note: '',
    proposal_keyword: '',
    proposal_category_id: null,
  };
}
