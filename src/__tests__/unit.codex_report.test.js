import { describe, it, expect } from 'vitest';
import { buildCodexReport, reportSince } from '../utils/codexReport';
import { reviewByRule, ruleMatches, applyAgentSettings, usageLimitResumeAt } from '../../scripts/lib/codexRules.mjs';

const NOW = Date.parse('2026-12-04T09:00:00+10:00');
const at = days => new Date(NOW - days * 864e5).toISOString();
const cats = [
  { id: 'groc', l: 'Groceries', t: 'expense', col: '#0a0' },
  { id: 'dine', l: 'Dining', t: 'expense', col: '#a00' },
  { id: 'tran', l: 'Transport', t: 'expense', col: '#00a' },
  { id: 'sal', l: 'Salary', t: 'income', col: '#0aa' },
  { id: 'save', l: 'Savings', t: 'asset', col: '#aaa' },
];
let n = 0;
const row = (method, cat, amount, extra = {}) => ({
  id: `r${++n}`, transaction_id: `t${n}`, method, category_id: cat, rule_keyword: null, confidence: null,
  reason: null, review_flag: null, proposal: null, allocated_at: at(1), reviewed_at: null, corrected_to: null, corrected_at: null,
  ...extra,
  transactions: { id: `t${n}`, description: extra.desc || 'X', amount, date: '2026-12-01', category_id: extra.current ?? cat, account_id: null },
});

describe('Codex report', () => {
  it('splits a window into rule, judgement and flagged, and sums the money', () => {
    const rows = [
      row('rule', 'groc', -100, { rule_keyword: 'woolworths' }),
      row('rule', 'groc', -50, { rule_keyword: 'woolworths' }),
      row('rule', 'sal', 3000, { rule_keyword: 'salary acme' }),
      row('codex', 'dine', -40, { confidence: 71 }),
      row('codex', 'tran', -10, { confidence: 95 }),
      row('flagged', 'save', -4000, { review_flag: 'transfer_refund' }),
      row('codex', 'dine', -999, { confidence: 50, allocated_at: at(40) }), // outside the window
    ];
    const r = buildCodexReport({ rows, cats, since: reportSince(null, NOW), now: NOW });
    expect(r.total).toBe(6);
    expect(r.counts).toEqual({ rule: 3, codex: 2, flagged: 1 });
    expect(r.judgement.map(x => x.confidence)).toEqual([71]);
    expect(r.confidentCount).toBe(1);
    expect(r.ruleGroups[0]).toMatchObject({ keyword: 'woolworths', total: -150 });
    expect(r.ruleCount).toBe(2);
    expect(r.money.out).toBeCloseTo(200);
    expect(r.money.income).toBe(3000);
    expect(r.money.transfers).toEqual([-4000]);
    expect(r.whereItWent.map(w => w.label)).toEqual(['Groceries', 'Dining', 'Transport']);
    expect(r.flagged).toHaveLength(1);
  });

  it('keeps older open flags, counts corrections against accuracy, and follows the current category', () => {
    const rows = [
      row('flagged', 'groc', -10, { review_flag: 'uncertain', allocated_at: at(10) }),
      row('codex', 'tran', -20, { confidence: 60, corrected_to: 'dine', current: 'dine' }),
      row('codex', 'dine', -30, { confidence: 80 }),
    ];
    const r = buildCodexReport({ rows, cats, since: Date.parse(at(2)), now: NOW });
    expect(r.flagged).toHaveLength(1);
    expect(r.accuracy.kept).toBe(2);
    expect(r.accuracy.total).toBe(3);
    expect(r.whereItWent.find(w => w.id === 'dine').total).toBe(50);
    expect(r.toReview).toHaveLength(3);
  });

  it('clears reviewed and corrected flags from the table while counting them in the report', () => {
    const open = row('flagged', 'groc', -10);
    const rows = [
      open,
      row('flagged', 'groc', -15, { reviewed_at: at(0) }),
      row('flagged', 'groc', -20, { corrected_to: 'dine', current: 'dine' }),
    ];
    const report = buildCodexReport({ rows, cats, since: Date.parse(at(2)), now: NOW });
    expect(report.flagged).toEqual([open]);
    expect(report.counts.flagged).toBe(3);
  });

  it('groups proposals, counts past matches, shows moves and hides ones a saved rule covers', () => {
    const rows = [
      row('codex', 'tran', -20, { desc: 'UBER *EATS 1', proposal: { keyword: 'uber *eats', category_id: 'dine', note: 'You moved these.' }, corrected_to: 'dine', corrected_at: at(3), current: 'dine' }),
      row('codex', 'dine', -25, { desc: 'UBER *EATS 2', proposal: { keyword: 'uber *eats', category_id: 'dine' } }),
      row('codex', 'groc', -5, { desc: 'ALDI', proposal: { keyword: 'aldi', category_id: 'groc' } }),
    ];
    const txns = [{ desc: 'UBER *EATS 1', cat: 'dine' }, { desc: 'UBER *EATS 2', cat: 'dine' }, { desc: 'uber *eats 3', cat: 'tran' }];
    const r = buildCodexReport({ rows, cats, txns, rules: [{ keyword: 'ALDI' }], since: 0, now: NOW });
    expect(r.proposals).toHaveLength(1);
    expect(r.proposals[0]).toMatchObject({ keyword: 'uber *eats', wouldMatch: 3, agree: 2, note: 'You moved these.' });
    expect(r.proposals[0].rowIds).toHaveLength(2);
    expect(r.proposals[0].moves).toEqual([expect.objectContaining({ from: 'tran', to: 'dine' })]);
  });
});

describe('Codex report: new accounts and corrections', () => {
  it('groups account proposals by label and type, and drops ones that now exist', () => {
    const rows = [
      row('codex', 'dine', -7, { account_proposal: { label: 'Snacks', type: 'expense', note: 'Small convenience buys.' } }),
      row('flagged', 'dine', -9.5, { account_proposal: { label: 'snacks ', type: 'expense' } }),
      row('codex', 'groc', -20, { account_proposal: { label: 'Groceries', type: 'expense' } }),
      row('codex', 'groc', -20, { account_proposal: { label: 'Gifts', type: 'expense' }, current: 'dine' }),
    ];
    const r = buildCodexReport({ rows, cats, since: reportSince(null, NOW), now: NOW });
    expect(r.accountProposals.map(p => p.label)).toEqual(['Snacks', 'Gifts']);
    expect(r.accountProposals[0]).toMatchObject({ type: 'expense', note: 'Small convenience buys.', total: -16.5, from: ['dine'] });
    expect(r.accountProposals[0].rowIds).toHaveLength(2);
    expect(r.accountProposals[1].from).toEqual(['dine']);
  });

  it('lists corrections, newest first', () => {
    const rows = [
      row('codex', 'dine', -7, { corrected_to: 'groc', corrected_at: at(3), current: 'groc' }),
      row('rule', 'tran', -9, { corrected_to: 'dine', corrected_at: at(1), current: 'dine' }),
      row('codex', 'groc', -20),
    ];
    const r = buildCodexReport({ rows, cats, since: reportSince(null, NOW), now: NOW });
    expect(r.learned.map(x => x.corrected_to)).toEqual(['dine', 'groc']);
  });
});

describe('Worker saved-rule matching', () => {
  const categories = [{ id: 'groc', label: 'Groceries' }, { id: 'fuel', label: 'Fuel' }, { id: 'util', label: 'Utilities' }];
  it('matches like the app: contains, amount and direction, first rule wins', () => {
    const rule = { keyword: 'woolworths', categoryId: 'groc', direction: 'out', minimum: 10 };
    expect(ruleMatches(rule, { description: 'WOOLWORTHS 1532', amount: -20 })).toBe(true);
    expect(ruleMatches(rule, { description: 'WOOLWORTHS 1532', amount: 20 })).toBe(false);
    expect(ruleMatches(rule, { description: 'WOOLWORTHS 1532', amount: -5 })).toBe(false);
    expect(reviewByRule({ id: 't', description: 'COLES', amount: -5 }, [rule], categories)).toBeNull();
    expect(reviewByRule({ id: 't', description: 'WOOLWORTHS', amount: -50 }, [rule], categories))
      .toMatchObject({ category_id: 'groc', method: 'rule', review_flag: 'none' });
  });
  it('flags disagreeing rules as a conflict and applies the first', () => {
    const rules = [{ keyword: 'origin', categoryId: 'util' }, { keyword: 'energy', categoryId: 'fuel' }];
    const r = reviewByRule({ id: 't', description: 'ORIGIN ENERGY HOLDINGS', amount: -312.4 }, rules, categories);
    expect(r).toMatchObject({ category_id: 'util', review_flag: 'rule_conflict' });
    expect(r.reason).toContain('ORIGIN → Utilities');
  });
  it('ignores rules whose category is not offered', () => {
    expect(reviewByRule({ id: 't', description: 'BP', amount: -1 }, [{ keyword: 'bp', categoryId: 'gone' }], categories)).toBeNull();
  });
});

describe('Worker agent settings', () => {
  const codex = { method: 'codex', confidence: 70, review_flag: 'none', reason: 'Coffee shop.', proposal_keyword: 'cafe', proposal_category_id: 'c1', rule_note: 'Always food.' };
  const rule = { method: 'rule', confidence: null, review_flag: 'none', reason: 'Saved rule.', proposal_keyword: '', proposal_category_id: null, rule_note: '' };

  it('changes nothing with default settings', () => {
    expect(applyAgentSettings([codex, rule], undefined)).toEqual([codex, rule]);
  });

  it('flags Codex allocations below the threshold, but not saved-rule ones', () => {
    const [a, b] = applyAgentSettings([codex, rule], { minConfidence: 80 });
    expect(a.review_flag).toBe('uncertain');
    expect(a.reason).toBe('Coffee shop. Below your 80% confidence threshold.');
    expect(b).toEqual(rule);
    expect(applyAgentSettings([codex], { minConfidence: 70 })[0].review_flag).toBe('none');
  });

  it('keeps an existing flag', () => {
    const [a] = applyAgentSettings([{ ...codex, review_flag: 'transfer_refund' }], { minConfidence: 95 });
    expect(a.review_flag).toBe('transfer_refund');
    expect(a.reason).toBe('Coffee shop.');
  });

  it('drops rule proposals when proposeRules is off', () => {
    const [a] = applyAgentSettings([codex], { proposeRules: false });
    expect(a).toMatchObject({ proposal_keyword: '', proposal_category_id: null, rule_note: '' });
  });
});

describe('Worker usage-limit pause', () => {
  const now = new Date(2026, 11, 4, 12, 45);
  const message = 'ERROR: You’ve hit your usage limit. Upgrade to Pro … or try again at 3:30 PM.';

  it('waits until the time Codex gives, plus a minute', () => {
    const at = usageLimitResumeAt(message, now);
    expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([4, 15, 31]);
  });

  it('rolls over to tomorrow when that time has passed', () => {
    const at = usageLimitResumeAt(message.replace('3:30 PM', '9:05 AM'), now);
    expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([5, 9, 6]);
  });

  it('waits 30 minutes when no time is given, and ignores other errors', () => {
    expect(usageLimitResumeAt('You have hit your usage limit.', now) - now).toBe(30 * 60_000);
    expect(usageLimitResumeAt('stream disconnected', now)).toBeNull();
  });
});
