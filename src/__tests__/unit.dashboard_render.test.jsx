import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const daysAgo = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
let settings = {};

vi.mock('../context/AppContext', () => ({
  useApp: () => ({
    txns: [
      { id: 't1', date: daysAgo(3), amt: 5000, cat: 'inc', account_id: 'a1' },
      { id: 't2', date: daysAgo(40), amt: 5000, cat: 'inc', account_id: 'a1' },
      { id: 't3', date: daysAgo(70), amt: 5000, cat: 'inc', account_id: 'a1' },
      { id: 't4', date: daysAgo(45), amt: -1200, cat: 'rent', account_id: 'a1' },
      { id: 't5', date: daysAgo(2), amt: -80, cat: null, account_id: 'a1' },
    ],
    accounts: [{ id: 'a1', name: 'Everyday', type: 'checking', colour: '#d4a017', opening_balance: 100 }],
    catMap: { inc: { id: 'inc', l: 'Salary', t: 'income' }, rent: { id: 'rent', l: 'Rent', t: 'expense' } },
    budgets: [], journals: [], org: { id: 'o1' }, orgSettings: settings, setOrgSettings: () => {}, toast: () => {},
  }),
}));

const { Dashboard } = await import('../views/Dashboard');

describe('Dashboard render', () => {
  it('shows statement vs book balances, reconcile actions and empty obligation balances', () => {
    settings = {};
    const html = renderToStaticMarkup(<Dashboard onNavigate={() => {}} />);
    expect(html).toContain('Statement balance');
    expect(html).toContain('Statement less books');
    expect(html).toContain('Reconcile 1 item');
    expect(html).toContain('Review reconciled');
    expect(html).toContain('background:#d4a017');
    expect(html).toContain('Owed to you');
    expect(html).toContain('Nothing owed to you.');
    expect(html).toContain('All paid up.');
  });

  it('shows saved bills, the account number and the surplus allocation', () => {
    settings = {
      bankStatements: { a1: { number: '06 2000 1234 4821', balance: 9000, date: null } },
      payables: [{ id: 'b1', contact: 'Telstra', amount: 89, issued: daysAgo(5), due: daysAgo(-5), reference: 'TEL-1', paidOn: null }],
    };
    const html = renderToStaticMarkup(<Dashboard onNavigate={() => {}} />);
    expect(html).toContain('··4821');
    expect(html).toContain('Telstra');
    expect(html).toContain('Mark paid');
    expect(html).toContain('Investments');
    expect(html).toContain('Offset');
  });

  it('keeps settled invoices in history with a link to the bank transaction', () => {
    settings = { receivables: [{ id: 'i1', contact: 'Customer', amount: 50, paidOn: daysAgo(1), transactionId: 't1' }] };
    const html = renderToStaticMarkup(<Dashboard onNavigate={() => {}} />);
    expect(html).toContain('Nothing owed to you.');
    expect(html).toContain('Received (1)');
    expect(html).toContain('View transaction');
  });
});
