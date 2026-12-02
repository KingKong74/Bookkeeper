/**
 * views/Dashboard.jsx — Financial overview
 * Calm & minimal refresh: see design/screens/dashboard.html and styles/dashboard.css.
 * Colour on numbers only when it means something: money in is green, red is
 * kept for a real problem (deficit, overdrawn, over budget), amber/orange means
 * "needs attention".
 */

import { useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { fmt, filterByDateRange, runAutoCatRules } from '../utils/helpers';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const MINUS = '−';

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/** Local YYYY-MM-DD (toISOString would shift to UTC and land on the previous day in AEST). */
function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** $1,234.56 with a real minus sign; `plus` adds a leading + for positives. */
function money(n, { plus = false } = {}) {
  if (n < -0.005) return MINUS + fmt(n);
  return (plus && n > 0.005 ? '+' : '') + fmt(n);
}

/** Compact net label for chart axis: +$2.6k / −$740 */
function moneyK(n) {
  const a = Math.abs(n);
  const body = a >= 1000 ? `$${(a / 1000).toFixed(1)}k` : `$${Math.round(a)}`;
  return (n < -0.5 ? MINUS : '+') + body;
}

function shortDate(iso) {
  const [y, m, d] = (iso || '').split('-').map(Number);
  if (!y || !m || !d) return iso || '';
  return new Date(y, m - 1, d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

function getMonths(txns, n = 6) {
  const now = new Date();
  return Array.from({ length: n }, (_, i) => {
    const d    = new Date(now.getFullYear(), now.getMonth() - (n - 1 - i), 1);
    const from = ymd(d);
    const to   = ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    const mo   = filterByDateRange(txns, from, to);
    const inc  = mo.filter(t => t.amt > 0).reduce((s, t) => s + t.amt, 0);
    const exp  = Math.abs(mo.filter(t => t.amt < 0).reduce((s, t) => s + t.amt, 0));
    return { label: d.toLocaleString('en-AU', { month: 'short' }), from, to, income: inc, expenses: exp, net: inc - exp, txns: mo };
  });
}

function buildInsights(txns, catMap, prevTxns) {
  // Largest single expense
  const expenses = txns.filter(t => t.amt < 0).sort((a, b) => a.amt - b.amt);
  const biggest  = expenses[0] || null;

  // Fastest growing category vs last period
  const byCat = (ts) => {
    const m = {};
    ts.forEach(t => {
      const c = catMap[t.cat];
      if (!c || c.t !== 'expense') return;
      m[c.l] = (m[c.l] || 0) + Math.abs(t.amt);
    });
    return m;
  };
  const cur = byCat(txns), prev = byCat(prevTxns);
  const catDelta = Object.entries(cur)
    .map(([l, v]) => ({ l, v, prev: prev[l] || 0, delta: v - (prev[l] || 0) }))
    .filter(x => x.delta > 0 && x.prev > 0)
    .sort((a, b) => b.delta - a.delta);
  const runaway = catDelta[0] ? { ...catDelta[0], pct: Math.round(catDelta[0].delta / catDelta[0].prev * 100) } : null;

  // Unusual transaction: well above the average for its category
  const avgByCat = {};
  txns.filter(t => t.amt < 0).forEach(t => {
    const c = catMap[t.cat]; if (!c) return;
    if (!avgByCat[c.id]) avgByCat[c.id] = { sum: 0, count: 0 };
    avgByCat[c.id].sum += Math.abs(t.amt);
    avgByCat[c.id].count++;
  });
  let unusual = null;
  for (const t of txns) {
    if (t.amt >= 0) continue;
    const c = catMap[t.cat]; if (!c || !avgByCat[c.id]) continue;
    const avg = avgByCat[c.id].sum / avgByCat[c.id].count;
    if (Math.abs(t.amt) > avg * 2.5 && Math.abs(t.amt) > 100) { unusual = { ...t, ratio: Math.abs(t.amt) / avg }; break; }
  }

  // Recurring spend detection: same payee/description seen in 2+ months
  const groups = {};
  txns.forEach(t => {
    const key = (t.payee || t.desc || '').toLowerCase().slice(0, 35);
    if (!key) return;
    if (!groups[key]) groups[key] = { months: new Set(), total: 0, amt: t.amt, desc: t.desc, payee: t.payee, last: t.date };
    const g = groups[key];
    g.months.add(t.date.slice(0, 7));
    g.total += t.amt;
    if (t.date > g.last) g.last = t.date;
  });
  const recurring = Object.values(groups)
    .filter(g => g.months.size >= 2 && g.amt < 0)
    .map(g => ({ ...g, monthly: Math.abs(g.total / g.months.size) }))
    .sort((a, b) => b.monthly - a.monthly);
  const recurringCost = recurring.reduce((s, g) => s + g.monthly, 0);

  return { biggest, runaway, unusual, recurring, recurringCost };
}

const TYPE_LABEL = { checking: 'Transaction', savings: 'Savings', credit_card: 'Credit card', investment: 'Investment', loan: 'Loan' };
const isLiability = a => a.type === 'credit_card' || a.type === 'loan';

// ─────────────────────────────────────────────────────────────────────────────
// Small pieces
// ─────────────────────────────────────────────────────────────────────────────

const Icon = {
  plus: <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><path d="M8 3v10M3 8h10" /></svg>,
};

function Kpi({ label, value, valueClass = '', children }) {
  return (
    <div className="card kpi">
      <div className="kpi-l">{label}</div>
      <div className={`kpi-v ${valueClass}`}>{value}</div>
      <div className="kpi-s">{children}</div>
    </div>
  );
}

/** Change vs prior period. Green only when it moved the good way; otherwise quiet. */
function Delta({ cur, prev, goodWhenUp }) {
  if (!(prev > 0)) return null;
  const pct = Math.round((cur - prev) / prev * 100);
  const up = pct >= 0;
  const good = up === goodWhenUp && pct !== 0;
  return <span className={`delta ${good ? 'up' : ''}`}>{up ? '↑' : '↓'} {Math.abs(pct)}%</span>;
}

function Insight({ colour, title, children }) {
  return (
    <div className="ins-row">
      <span className="dot" style={{ background: colour }} />
      <div><b>{title}</b><span>{children}</span></div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Dashboard
// ─────────────────────────────────────────────────────────────────────────────

export function Dashboard({ onNavigate }) {
  const { txns: _t, catMap, rules: _r, accounts: _a, dateFrom, dateTo, budgets } = useApp();
  const txns     = useMemo(() => _t || [], [_t]);
  const rules    = _r || [];
  const accounts = useMemo(() => _a || [], [_a]);

  const ft = useMemo(() => filterByDateRange(txns, dateFrom, dateTo), [txns, dateFrom, dateTo]);

  // Previous period (same length, immediately before)
  const prevFt = useMemo(() => {
    const from = new Date(dateFrom);
    const days = Math.round((new Date(dateTo) - from) / 864e5);
    const prevTo   = new Date(from - 864e5).toISOString().slice(0, 10);
    const prevFrom = new Date(from - (days + 1) * 864e5).toISOString().slice(0, 10);
    return filterByDateRange(txns, prevFrom, prevTo);
  }, [txns, dateFrom, dateTo]);

  // KPIs
  const income   = ft.filter(t => t.amt > 0).reduce((s, t) => s + t.amt, 0);
  const expenses = Math.abs(ft.filter(t => t.amt < 0).reduce((s, t) => s + t.amt, 0));
  const net      = income - expenses;
  const prevInc  = prevFt.filter(t => t.amt > 0).reduce((s, t) => s + t.amt, 0);
  const prevExp  = Math.abs(prevFt.filter(t => t.amt < 0).reduce((s, t) => s + t.amt, 0));
  const savingsRate = income > 0 ? (net / income) * 100 : 0;

  const unallocated = ft.filter(t => !t.cat).length;
  const suggestions = runAutoCatRules(txns, rules).length;
  const toReview    = unallocated + suggestions;

  // Monthly cash flow
  const months   = useMemo(() => getMonths(txns, 6), [txns]);
  const chartMax = Math.max(...months.flatMap(m => [m.income, m.expenses]), 1);

  // Spending by category
  const byCat = useMemo(() => {
    const m = {};
    ft.forEach(t => {
      const c = catMap[t.cat];
      if (!c || c.t !== 'expense') return;
      if (!m[c.id]) m[c.id] = { id: c.id, l: c.l, v: 0 };
      m[c.id].v += Math.abs(t.amt);
    });
    return Object.values(m).sort((a, b) => b.v - a.v).slice(0, 6);
  }, [ft, catMap]);
  const maxCat = byCat[0]?.v || 1;

  // Top payees by size of flow
  const byPayee = useMemo(() => {
    const m = {};
    ft.forEach(t => {
      const key = t.payee_id || t.payee;
      if (!key) return;
      if (!m[key]) m[key] = { name: t.payee || '?', v: 0, n: 0, cats: {} };
      m[key].v += t.amt;
      m[key].n += 1;
      const c = catMap[t.cat]?.l;
      if (c) m[key].cats[c] = (m[key].cats[c] || 0) + 1;
    });
    return Object.values(m)
      .map(p => ({ ...p, cat: Object.entries(p.cats).sort((a, b) => b[1] - a[1])[0]?.[0] }))
      .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
      .slice(0, 4);
  }, [ft, catMap]);

  const insights = useMemo(() => buildInsights(ft, catMap, prevFt), [ft, prevFt, catMap]);

  // Account balances (all-time, not period-filtered)
  const acctRows = useMemo(() => accounts.map(a => ({
    account: a,
    balance: (a.opening_balance || 0) + txns.filter(t => t.account_id === a.id).reduce((s, t) => s + t.amt, 0),
  })), [accounts, txns]);
  const shownBalance = r => (isLiability(r.account) ? -Math.abs(r.balance) : r.balance);
  const netWorth    = acctRows.reduce((s, r) => s + shownBalance(r), 0);
  const totalLiquid = acctRows
    .filter(r => r.account.type === 'checking' || r.account.type === 'savings')
    .reduce((s, r) => s + r.balance, 0);

  // Cash runway: liquid cash ÷ average monthly spend over the completed months shown
  const pastSpend  = months.slice(0, -1).map(m => m.expenses).filter(v => v > 0);
  const avgSpend   = pastSpend.length ? pastSpend.reduce((s, v) => s + v, 0) / pastSpend.length : months[months.length - 1].expenses;
  const runway     = avgSpend > 0 ? totalLiquid / avgSpend : Infinity;

  // Recent transactions
  const recent = useMemo(() => [...ft].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6), [ft]);

  // Budgets: this month's spend against each monthly target
  const budgetRows = useMemo(() => {
    const list = Array.isArray(budgets)
      ? budgets.map(b => ({ id: b.id || b.category_id, catId: b.category_id, amount: Number(b.monthly_amount ?? b.amount) || 0 }))
      : Object.entries(budgets || {}).map(([catId, amount]) => ({ id: catId, catId, amount: Number(amount) || 0 }));
    const thisMonth = months[months.length - 1];
    return list
      .filter(b => b.amount > 0 && catMap[b.catId])
      .map(b => {
        const spent = Math.abs(thisMonth.txns.filter(t => t.cat === b.catId && t.amt < 0).reduce((s, t) => s + t.amt, 0));
        return { ...b, name: catMap[b.catId].l, spent, pct: clamp(spent / b.amount * 100, 0, 100), over: spent > b.amount };
      })
      .sort((a, b) => b.spent / b.amount - a.spent / a.amount)
      .slice(0, 4);
  }, [budgets, months, catMap]);

  const todayStr = new Date().toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const whole = n => '$' + Math.round(Math.abs(n)).toLocaleString('en-AU');

  return (
    <div className="dash">

      {/* ── Header ── */}
      <div className="ph">
        <div>
          <div className="ph-eyebrow">{todayStr}</div>
          <h2>Financial overview</h2>
        </div>
        <div className="ph-actions">
          {toReview > 0 && (
            <button className="dbtn dbtn-attn" onClick={() => onNavigate('approve')}>
              <span className="dot" style={{ background: 'var(--attn)' }} />{toReview} to review
            </button>
          )}
          <button className="dbtn dbtn-primary" onClick={() => onNavigate('transactions')}>{Icon.plus}Transaction</button>
        </div>
      </div>

      {/* ── KPIs ── */}
      <section className="kpis">
        <Kpi label="Income" value={fmt(income)}>
          {prevInc > 0
            ? <><Delta cur={income} prev={prevInc} goodWhenUp />vs prior period</>
            : `${ft.filter(t => t.amt > 0).length} entries`}
        </Kpi>
        <Kpi label="Expenses" value={fmt(expenses)}>
          {prevExp > 0
            ? <><Delta cur={expenses} prev={prevExp} goodWhenUp={false} />vs prior period</>
            : `${ft.filter(t => t.amt < 0).length} entries`}
        </Kpi>
        <Kpi label={net >= 0 ? 'Surplus' : 'Deficit'} value={money(net)} valueClass={net > 0.005 ? 'pos' : net < -0.005 ? 'neg' : ''}>
          {income > 0 ? `${savingsRate.toFixed(1)}% savings rate` : 'No income this period'}
        </Kpi>
        <Kpi label="Net worth" value={money(netWorth)} valueClass={netWorth < -0.005 ? 'neg' : ''}>
          {acctRows.length} account{acctRows.length !== 1 ? 's' : ''}
        </Kpi>
      </section>

      {/* ── Cash flow + runway/insights ── */}
      <section className="row-cash">
        <div className="card">
          <div className="card-h">
            <h3>Cash flow</h3>
            <div className="legend">
              <span><i style={{ background: 'var(--chart-in)' }} />Income</span>
              <span><i style={{ background: 'var(--chart-out)' }} />Expenses</span>
            </div>
          </div>
          <div className="card-b">
            <div className="chart">
              {months.map((m, i) => (
                <div key={m.from} className={`m ${i === months.length - 1 ? 'now' : ''}`}
                  title={`${m.label}: in ${fmt(m.income)}, out ${fmt(m.expenses)}`}>
                  <div className="b in"  style={{ height: `${clamp(m.income / chartMax, 0, 1) * 100}%`, minHeight: m.income > 0 ? 2 : 0 }} />
                  <div className="b out" style={{ height: `${clamp(m.expenses / chartMax, 0, 1) * 100}%`, minHeight: m.expenses > 0 ? 2 : 0 }} />
                </div>
              ))}
            </div>
            <div className="xlabels">
              {months.map((m, i) => (
                <div key={m.from} className={i === months.length - 1 ? 'now' : ''}>
                  {m.label}
                  <div className={`net ${m.net < -0.5 ? 'neg' : ''}`}>{moneyK(m.net)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-b" style={{ paddingTop: 20 }}>
              <div className="kpi-l">Cash runway</div>
              {isFinite(runway) ? (
                <>
                  <div className={`runway-v num ${runway < 3 ? 'neg' : ''}`}>
                    {runway < 0 ? '0.0' : runway.toFixed(1)}<small>months</small>
                  </div>
                  <div className="kpi-s">At the average spend of {fmt(avgSpend)} a month</div>
                </>
              ) : (
                <>
                  <div className="runway-v num">—</div>
                  <div className="kpi-s">No spending recorded in the last six months</div>
                </>
              )}
            </div>
          </div>
          <div className="card" style={{ flex: 1 }}>
            <div className="card-h"><h3>Insights</h3></div>
            <div className="card-b ins">
              {insights.runaway && (
                <Insight colour="var(--a)" title={`${insights.runaway.l} up ${insights.runaway.pct}%`}>
                  Fastest growing category vs prior period
                </Insight>
              )}
              {insights.biggest && (
                <Insight colour="var(--stone)" title={`${insights.biggest.payee || insights.biggest.desc} — ${fmt(insights.biggest.amt)}`}>
                  Largest single expense this period
                </Insight>
              )}
              {insights.unusual && (
                <Insight colour="var(--attn)" title={`Unusual spend at ${insights.unusual.payee || insights.unusual.desc}`}>
                  {fmt(insights.unusual.amt)} on {shortDate(insights.unusual.date)}, about {Math.round(insights.unusual.ratio)}× your usual
                </Insight>
              )}
              {income > 0 && savingsRate >= 20 && (
                <Insight colour="var(--pos)" title={`Savings rate ${savingsRate.toFixed(1)}%`}>On track this period</Insight>
              )}
              {net < -0.005 && (
                <Insight colour="var(--neg)" title="Spending exceeds income">By {fmt(net)} this period</Insight>
              )}
              {!insights.runaway && !insights.biggest && !insights.unusual && (
                <Insight colour="var(--stone)" title="Nothing to flag yet">Categorise more transactions to see spending insights</Insight>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ── Spending + accounts ── */}
      <section className="row-2">
        <div className="card">
          <div className="card-h"><h3>Spending breakdown</h3><button className="link" onClick={() => onNavigate('pl')}>Profit &amp; loss →</button></div>
          <div className="card-b">
            {byCat.length === 0 && <p className="empty">No categorised expenses in this period.</p>}
            {byCat.map((c, i) => (
              <div key={c.id} className="cat">
                <span title={c.l}>{c.l}</span>
                <div className={`bar ${i === 0 ? 'top' : ''}`}><i style={{ width: `${Math.max(c.v / maxCat * 100, 1)}%` }} /></div>
                <span className="v">{fmt(c.v)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-h"><h3>Accounts</h3><button className="link" onClick={() => onNavigate('accounts')}>Manage</button></div>
          <div className="card-b">
            {acctRows.length === 0 && <p className="empty">No accounts linked.</p>}
            {acctRows.map(r => {
              const bal = shownBalance(r);
              return (
                <div key={r.account.id} className="li">
                  <span className="dot" style={{ background: r.account.colour || 'var(--stone)' }} />
                  <div className="grow">
                    {r.account.name}
                    <div className="sub">{TYPE_LABEL[r.account.type] || r.account.type}</div>
                  </div>
                  <span className={`v num ${bal < -0.005 ? 'neg' : ''}`}>{money(bal)}</span>
                </div>
              );
            })}
            {acctRows.length > 0 && (
              <div className="acct-total"><span>Net worth</span><span className={`num ${netWorth < -0.005 ? 'neg' : ''}`}>{money(netWorth)}</span></div>
            )}
          </div>
        </div>
      </section>

      {/* ── Recurring + payees ── */}
      <section className="row-2">
        <div className="card">
          <div className="card-h">
            <h3>Recurring</h3>
            {insights.recurringCost > 0 && <span className="muted num" style={{ fontSize: 13 }}>{fmt(insights.recurringCost)} / month</span>}
          </div>
          <div className="card-b">
            {insights.recurring.length === 0 && <p className="empty">No recurring payments detected in this period.</p>}
            {insights.recurring.slice(0, 4).map(r => (
              <div key={(r.payee || r.desc) + r.last} className="li">
                <div className="grow">
                  {r.payee || r.desc}
                  <div className="sub">Seen in {r.months.size} months · last {shortDate(r.last)}</div>
                </div>
                <span className="v num">{fmt(r.monthly)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-h"><h3>Top payees</h3><button className="link" onClick={() => onNavigate('payees')}>Report</button></div>
          <div className="card-b">
            {byPayee.length === 0 && <p className="empty">No payees in this period.</p>}
            {byPayee.map(p => (
              <div key={p.name} className="li">
                <div className="grow">
                  {p.name}
                  <div className="sub">{p.cat ? `${p.cat} · ` : ''}{p.n} payment{p.n !== 1 ? 's' : ''}</div>
                </div>
                <span className={`v num ${p.v > 0.005 ? 'pos' : ''}`}>{money(p.v, { plus: true })}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Recent + budgets/quick actions ── */}
      <section className="row-recent">
        <div className="card">
          <div className="card-h"><h3>Recent transactions</h3><button className="link" onClick={() => onNavigate('transactions')}>View all</button></div>
          <div style={{ paddingTop: 12 }}>
            {recent.length === 0 ? (
              <div className="card-b" style={{ paddingTop: 0 }}><p className="empty">No transactions in the selected period.</p></div>
            ) : (
              <table className="tbl">
                <colgroup><col style={{ width: 92 }} /><col /><col className="hide-sm" style={{ width: 170 }} /><col style={{ width: 130 }} /></colgroup>
                <tbody>
                  {recent.map(t => {
                    const c = catMap[t.cat];
                    return (
                      <tr key={t.id}>
                        <td className="muted num">{shortDate(t.date)}</td>
                        <td className="desc" title={t.desc}>{t.desc || t.payee}</td>
                        <td className="hide-sm">
                          {c ? <span className="pill" title={c.l}>{c.l}</span> : <span className="pill attn">Uncategorised</span>}
                        </td>
                        <td className={`r num ${t.amt > 0 ? 'pos' : ''}`}>{money(t.amt, { plus: true })}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-h"><h3>Budget tracker</h3><button className="link" onClick={() => onNavigate('budgets')}>Manage</button></div>
            <div className="card-b">
              {budgetRows.length === 0 && <p className="empty">No monthly budgets set yet.</p>}
              {budgetRows.map(b => (
                <div key={b.id} className="bud">
                  <div className="bud-h">
                    <span>{b.name}</span>
                    <span className={`num ${b.over ? 'neg' : ''}`}>{whole(b.spent)} of {whole(b.amount)}</span>
                  </div>
                  <div className={`bar ${b.over ? 'over' : ''}`}><i style={{ width: `${b.pct}%` }} /></div>
                </div>
              ))}
            </div>
          </div>
          <div className="card">
            <div className="card-h"><h3>Quick actions</h3></div>
            <div className="card-b qa">
              <button className="dbtn" onClick={() => onNavigate('import')}>Import statement</button>
              <button className="dbtn" onClick={() => onNavigate('approve')}>Categorise</button>
              <button className="dbtn" onClick={() => onNavigate('accounts')}>Bank accounts</button>
              <button className="dbtn" onClick={() => onNavigate('pl')}>Profit &amp; loss</button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
