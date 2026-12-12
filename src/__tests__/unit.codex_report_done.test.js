import { describe, it, expect } from 'vitest';
import { buildCodexReport } from '../utils/codexReport';

const now = Date.parse('2026-12-04T00:00:00Z');
const row = (id, method, extra = {}) => ({
  id, method, transaction_id: `t${id}`, category_id: 'c', confidence: 50, allocated_at: '2026-12-03T00:00:00Z',
  reviewed_at: null, corrected_to: null, rule_keyword: method === 'rule' ? 'coffee' : null,
  transactions: { id: `t${id}`, description: 'x', amount: -5, date: '2026-12-02', category_id: 'c' }, ...extra,
});

describe('checked and moved rows leave the report lists', () => {
  const rows = [
    row('1', 'flagged'), row('2', 'flagged', { reviewed_at: '2026-12-03T01:00:00Z' }), row('3', 'flagged', { corrected_to: 'd' }),
    row('4', 'codex'), row('5', 'codex', { reviewed_at: '2026-12-03T01:00:00Z' }), row('6', 'codex', { corrected_to: 'd' }),
    row('7', 'rule'), row('8', 'rule', { reviewed_at: '2026-12-03T01:00:00Z' }),
  ];
  const report = buildCodexReport({ rows, cats: [{ id: 'c', l: 'Food', t: 'expense' }, { id: 'd', l: 'Fuel', t: 'expense' }], since: 0, now });
  it('keeps only open flags', () => expect(report.flagged.map(r => r.id)).toEqual(['1']));
  it('keeps only unchecked Codex judgement', () => expect(report.judgement.map(r => r.id)).toEqual(['4']));
  it('keeps only unchecked rule rows', () => expect(report.ruleGroups.flatMap(g => g.rows.map(r => r.id))).toEqual(['7']));
  it('still counts everything allocated in the window', () => expect(report.counts).toEqual({ rule: 2, codex: 3, flagged: 3 }));
});

it('dismisses a flag without approving it or clearing separate proposals', () => {
  const dismissed = row('1', 'flagged', {
    flag_dismissed: true,
    proposal: { keyword: 'coffee', category_id: 'c' },
    account_proposal: { label: 'Coffee', type: 'expense' },
  });
  const report = buildCodexReport({ rows: [dismissed], cats: [{ id: 'c', l: 'Food' }], now });
  expect(report.flagged).toEqual([]);
  expect(report.toReview).toEqual([]);
  expect(report.accuracy).toEqual({ kept: 1, total: 1, pct: 100 });
  expect(report.total).toBe(1);
  expect(report.accountProposals[0].rowIds).toEqual(['1']);
  expect(report.proposals[0].rowIds).toEqual(['1']);
});

it.each(['account', 'rule'])('hides only the dismissed %s proposal', kind => {
  const allocation = row('1', 'flagged', {
    [kind + '_dismissed']: true,
    proposal: { keyword: 'coffee', category_id: 'c' },
    account_proposal: { label: 'Coffee', type: 'expense' },
  });
  const report = buildCodexReport({ rows: [allocation], cats: [{ id: 'c', l: 'Food' }], now });
  expect(report.flagged).toEqual([allocation]);
  expect(report.accountProposals).toHaveLength(kind === 'account' ? 0 : 1);
  expect(report.proposals).toHaveLength(kind === 'rule' ? 0 : 1);
  expect(allocation.account_proposal.label).toBe('Coffee');
  expect(allocation.proposal.keyword).toBe('coffee');
});
