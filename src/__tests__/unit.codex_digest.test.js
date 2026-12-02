import { describe, expect, it } from 'vitest';
import { buildCodexDigest, codexReviewFlag } from '../utils/codexDigest';

const categories = [{ id: 'fuel', l: 'Fuel', t: 'expense' }, { id: 'income', l: 'Salary', t: 'income' }];
const review = (id, values = {}) => ({
  id, suggested_cat_id: 'fuel', transactions: { category_id: null, amount: -15 },
  ...values,
});

describe('Codex allocation digest', () => {
  it('groups ready allocations and keeps flagged or legacy rule-feedback rows out of bulk approval', () => {
    const digest = buildCodexDigest([
      review('ready-1', { review_flag: 'none' }),
      review('ready-2', { review_flag: 'none', rule_note: 'Save the verified fuel merchant rule' }),
      review('unusual', { review_flag: 'unusual', reason: 'Check the amount' }),
      review('transfer', { review_flag: 'transfer_refund', suggested_cat_id: null }),
      review('legacy', { rule_note: 'Check the old keyword rule' }),
      review('missing', { suggested_cat_id: 'retired' }),
      review('income', { suggested_cat_id: 'income', transactions: { category_id: null, amount: 300 } }),
    ], categories);

    expect(digest.ready.map(row => row.id)).toEqual(['ready-1', 'ready-2', 'income']);
    expect(digest.categoryGroups.map(group => [group.id, group.rows.length, group.spent, group.received]))
      .toEqual([['fuel', 2, 30, 0], ['income', 1, 0, 300]]);
    expect([...digest.exceptions.keys()]).toEqual(['unusual', 'transfer_refund', 'rule_feedback', 'unavailable']);
    expect(digest.ruleProposals.map(row => row.id)).toEqual(['ready-2', 'legacy']);
  });

  it('retains rule proposals for allocated transactions and identifies older abstentions', () => {
    const resolved = review('allocated', {
      transactions: { category_id: 'fuel', amount: -20 },
      review_flag: 'uncertain', rule_note: 'Tighten the amount range',
    });
    const old = review('abstention', { suggested_cat_id: null, reason: 'Merchant is unclear' });
    expect(codexReviewFlag(resolved)).toBeNull();
    expect(codexReviewFlag(old)).toBe('uncertain');
    expect(buildCodexDigest([resolved], categories).ruleProposals).toEqual([resolved]);
  });
});
