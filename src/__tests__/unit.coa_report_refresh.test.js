/**
 * unit.coa_report_refresh.test.js
 * Chart of accounts changes that touch the ledger must reload the journals in the app context,
 * because the P&L, Balance Sheet and Trial Balance are built from them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ app: {}, post: vi.fn(), fetchJournals: vi.fn(), update: vi.fn() }));
vi.mock('react', async original => ({ ...await original(), useMemo: fn => fn(), useRef: value => ({ current: value }) }));
vi.mock('../context/AppContext', () => ({ useApp: () => h.app }));
vi.mock('../services/journalService', () => ({ fetchJournals: h.fetchJournals, postCategoryJournal: h.post }));
vi.mock('../services/categoryService', () => ({
  createCategory: vi.fn(), updateCategory: vi.fn(), deleteCategory: vi.fn(async () => {}), deactivateCategory: vi.fn(async () => {}),
}));
vi.mock('../lib/supabase', () => ({
  importFromMasterCOA: vi.fn(), createCategoryWithCode: vi.fn(), createReversalForCategory: vi.fn(async () => {}),
  reactivateCategory: vi.fn(), updateTransaction: h.update,
}));

const { useCOA } = await import('../views/Accounting/ChartOfAccounts/useCOA');
const fresh = [{ id: 'ledger' }];
const setter = key => value => { h.app[key] = typeof value === 'function' ? value(h.app[key]) : value; };

beforeEach(() => {
  vi.clearAllMocks();
  h.post.mockResolvedValue({});
  h.update.mockResolvedValue({});
  h.fetchJournals.mockResolvedValue(fresh);
  h.app = {
    org: { id: 'o' }, toast: vi.fn(), PALETTE: ['x'], dateFrom: '2026-07-01', dateTo: '2027-06-30', journals: [],
    cats: [{ id: 'a', l: 'A', t: 'expense' }, { id: 'b', l: 'B', t: 'expense' }],
    txns: [{ id: 't1', cat: 'a', amt: -5, date: '2026-08-01', account_id: 'bank' }],
    accounts: [{ id: 'bank', name: 'Bank' }],
  };
  h.app.setCats = setter('cats');
  h.app.setTxns = setter('txns');
  h.app.setJournals = setter('journals');
});

describe('chart of accounts changes reach the reports', () => {
  it('moving a transaction reposts its journal and reloads journals', async () => {
    expect(await useCOA().moveTransactions(['t1'], 'b')).toBe(true);
    expect(h.post).toHaveBeenCalledWith('o', expect.objectContaining({ id: 't1' }), expect.objectContaining({ id: 'b' }), h.app.accounts[0]);
    expect(h.app.txns[0].cat).toBe('b');
    expect(h.app.journals).toBe(fresh);
  });

  it('reports a failed repost but still reloads journals', async () => {
    h.post.mockRejectedValue(new Error('down'));
    expect(await useCOA().moveTransactions(['t1'], 'b')).toBe(false);
    expect(h.app.toast).toHaveBeenCalledWith(expect.stringContaining('could not be fully moved'));
    expect(h.app.journals).toBe(fresh);
  });

  it.each(['deactivateAccount', 'hardDeleteAccount'])('%s unassigns transactions and reloads journals', async action => {
    expect(await useCOA()[action](h.app.cats[0])).toBe(true);
    await vi.waitFor(() => expect(h.app.journals).toBe(fresh));
    expect(h.app.txns[0].cat).toBe(null);
  });
});
