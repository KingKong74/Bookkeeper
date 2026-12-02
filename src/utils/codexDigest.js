export const CODEX_FLAGS = {
  rule_conflict: 'Rule conflicts',
  transfer_refund: 'Transfers and refunds',
  unusual: 'Unusual activity',
  uncertain: 'Unclear allocations',
  rule_feedback: 'Rule feedback to check',
  unavailable: 'Unavailable categories',
};

export function codexReviewFlag(review, canAllocate = true) {
  if (review.transactions.category_id) return null;
  if (review.suggested_cat_id && !canAllocate) return 'unavailable';
  if (review.review_flag && review.review_flag !== 'none') return review.review_flag;
  if (!review.suggested_cat_id && (review.reason || review.rule_note)) return 'uncertain';
  return review.rule_note && !review.review_flag ? 'rule_feedback' : null;
}

export function buildCodexDigest(reviews, categories) {
  const byCategory = new Map(categories.map(category => [category.id, category]));
  const parents = new Set(categories.filter(category => category.is_active !== false).map(category => category.parent_id));
  const ready = [];
  const groups = new Map();
  const exceptions = new Map();
  const ruleProposals = [];

  for (const review of reviews) {
    const category = byCategory.get(review.suggested_cat_id);
    const assignable = Boolean(category?.t && category.is_active !== false && !parents.has(category.id));
    const flag = codexReviewFlag(review, assignable);
    if (review.rule_note) ruleProposals.push(review);
    if (flag) {
      if (!exceptions.has(flag)) exceptions.set(flag, []);
      exceptions.get(flag).push(review);
    } else if (!review.transactions.category_id && assignable) {
      ready.push(review);
      if (!groups.has(category.id)) {
        groups.set(category.id, { id: category.id, label: category.l, rows: [], spent: 0, received: 0 });
      }
      const group = groups.get(category.id);
      const amount = Number(review.transactions.amount) || 0;
      group.rows.push(review);
      group.spent += Math.max(-amount, 0);
      group.received += Math.max(amount, 0);
    }
  }

  const categoryGroups = [...groups.values()].sort((a, b) => b.rows.length - a.rows.length || a.label.localeCompare(b.label));
  return { ready, categoryGroups, exceptions, ruleProposals };
}
