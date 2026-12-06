import { useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { filterByDateRange } from '../utils/helpers';
import {
  accountBalances, activitySummary, budgetMonths, buildInsights, daysInRange, formatDate,
  formatMonth, getMonths, liquid, merchant, recurringExpenses, shiftDays, todayISO,
} from './dashboardData';

const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const money = (value, signed = false) => {
  const rounded = Math.round(Math.abs(value) * 100) / 100;
  return (rounded && value < 0 ? '−' : rounded && signed ? '+' : '') + currency.format(rounded);
};
const tone = value => value < -0.005 ? 'neg' : undefined;
const savings = ({ income, net }) => income > 0 ? (net / income * 100).toFixed(1) + '%' : '—';
const rangeLabel = (from, to) => from === to ? formatDate(from) : formatDate(from) + ' – ' + formatDate(to);
const sumBalances = rows => rows.reduce((total, row) => total + row.balance, 0);
const presets = [[1, 'Month'], [3, 'Quarter'], [6, '6 months'], [12, 'Full year']];

function Card({ title, action, children, className = '' }) {
  return <article className={`card dash-card ${className}`}>
    <header className="dash-card-header"><h3>{title}</h3>{action}</header>
    {children}
  </article>;
}

function LinkButton({ onClick, children }) {
  return <button type="button" className="dash-link" onClick={onClick}>{children}</button>;
}

function Facts({ values }) {
  return <dl className="dash-facts">
    {values.map(([label, value, colour]) => <div key={label}>
      <dt>{label}</dt><dd className={colour}>{value}</dd>
    </div>)}
  </dl>;
}

function FinanceFacts({ summary }) {
  return <Facts values={[
    ['Income', money(summary.income), 'pos'],
    ['Expenses', money(summary.expenses)],
    ['Net', money(summary.net, true), tone(summary.net)],
    ['Savings rate', savings(summary), summary.net < 0 && summary.income > 0 ? 'neg' : undefined],
  ]} />;
}

function PeriodControls({ from, to, months, onChange }) {
  const picker = useRef(null);
  const trigger = useRef(null);
  const [error, setError] = useState('');
  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const start = fields.get('from');
    const end = fields.get('to');
    if (start > end) {
      setError('Choose an end date on or after the start date.');
      return;
    }
    onChange({ from: start, to: end, months: null });
    picker.current.open = false;
    trigger.current.focus();
  }
  return <div className="dash-period">
    <div className="dash-segments" role="group" aria-label="Dashboard period">
      {presets.map(([value, label]) => <button key={value} type="button" aria-pressed={months === value}
        onClick={() => { picker.current.open = false; onChange({ months: value }); }}>{label}</button>)}
    </div>
    <details className="dash-range" ref={picker} onKeyDown={event => {
      if (event.key === 'Escape' && picker.current.open) {
        picker.current.open = false;
        trigger.current.focus();
      }
    }}>
      <summary className="btn" ref={trigger}>{rangeLabel(from, to)}</summary>
      <form className="card dash-range-form" key={from + to} onSubmit={submit} onChange={() => setError('')}>
        <label>From<input type="date" name="from" defaultValue={from} required /></label>
        <label>To<input type="date" name="to" defaultValue={to} required /></label>
        <button className="btn btn-a" type="submit">Show range</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  </div>;
}

function Track({ values, max, label }) {
  return <div className="dash-track" role="img" aria-label={label}>
    {values.map(([value, className]) => <span key={className} className={className}
      style={{ width: `${max > 0 ? Math.min(100, Math.max(0, value / max * 100)) : 0}%` }} />)}
  </div>;
}

function RunwayDial({ months }) {
  const value = months === null ? '—' : months > 18 ? '18+' : months.toFixed(1);
  const arc = 'M39 141 A72 72 0 1 1 141 141';
  return <span className="dash-dial">
    <svg viewBox="0 0 180 160" aria-hidden="true">
      {['neg', 'attn', 'ready', 'high'].map((segment, index) =>
        <path key={segment} className={segment} d={arc} pathLength="18"
          strokeDasharray="4.3 18" strokeDashoffset={-index * 4.5} />)}
      <path className="target" d={arc} pathLength="18" strokeDasharray=".55 18" strokeDashoffset="-5.725" />
      {months !== null && <polygon points="162,90 148,85 148,95"
        transform={`rotate(${135 + Math.min(18, months) * 15} 90 90)`} />}
      <text x="90" y="88" textAnchor="middle">{value}</text>
      <text className="dial-caption" x="90" y="105" textAnchor="middle">months without income</text>
      {[[28, 155, '0'], [9, 55, '4.5'], [90, 11, '9'], [170, 55, '13.5'], [152, 155, '18']]
        .map(([x, y, label]) => <text key={label} className="dial-caption" x={x} y={y} textAnchor="middle">{label}</text>)}
    </svg>
    <span className="dash-meta">{months === null ? 'Cash runway unavailable' : 'Target 6 months'}</span>
    {months !== null && <span className="dash-sr">Cash runway: {months.toFixed(1)} months without income</span>}
  </span>;
}

function FigureTable({ columns, rows, label }) {
  return <div className="dash-table"><table aria-label={label}>
    <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{rows.map(([key, first, ...values]) => <tr key={key}>
      <th scope="row">{first}</th>{values.map((value, index) => <td key={columns[index + 1]}>{value}</td>)}
    </tr>)}</tbody>
  </table></div>;
}

function Trend({ points, label }) {
  const amounts = points.map(point => point[1]);
  const low = Math.min(0, ...amounts);
  const high = Math.max(low + 1, ...amounts);
  const y = value => 144 - (value - low) / (high - low) * 144;
  return <>
    <div className="dash-trend" aria-hidden="true">
      <span>{money(high)}</span>
      <svg viewBox="0 0 600 144" preserveAspectRatio="none">
        <line x1="0" x2="600" y1={y(0)} y2={y(0)} />
        <polyline points={points.map(([, value], index) => `${600 * index / Math.max(1, points.length - 1)},${y(value)}`).join(' ')} />
      </svg>
      <span>{money(low)}</span>
      <div><span>{points[0][0]}</span><span>{points.at(-1)[0]}</span></div>
    </div>
    <details className="dash-details"><summary>View figures</summary>
      <FigureTable label={label} columns={['Date', label]} rows={points.map(([day, value], index) => [index, day, money(value)])} />
    </details>
  </>;
}

function MovementChart({ periods }) {
  const high = Math.max(1, ...periods.flatMap(item => [item.income, item.expenses]));
  const low = Math.min(0, ...periods.map(item => -item.net));
  const percent = amount => amount / (high - low) * 100;
  return <div className="dash-movement" aria-hidden="true">
    {periods.map(({ start, income, expenses, net }) => <div className="dash-movement-group" key={start}
      style={{ '--zero': `${percent(-low)}%` }}>
      {[[income, 'in'], [expenses, 'out'], [-net, 'net']].map(([value, name]) => <i className={name} key={name}
        style={{ bottom: `${percent(Math.min(0, value) - low)}%`, height: `${percent(Math.abs(value))}%` }} />)}
    </div>)}
  </div>;
}

function ProjectionRing({ baseline, forecast }) {
  const share = baseline.income / (baseline.income + baseline.expenses) * 100;
  return <span className="dash-projection">
    <span className="dash-summary-facts">
      <span>Inflows<strong>{money(baseline.income * 2)}</strong></span>
      <span>Outflows<strong>{money(baseline.expenses * 2)}</strong></span>
    </span>
    <span className="dash-ring">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="42" pathLength="100" className="out" />
        <circle cx="50" cy="50" r="42" pathLength="100" className="in" strokeDasharray={`${share} 100`} />
      </svg>
      <strong className={forecast > 0 ? 'pos' : tone(forecast)}>{money(forecast * 6, true)}</strong>
    </span>
  </span>;
}

function CostRows({ periods, weekly }) {
  const max = Math.max(1, ...periods.map(period => period.expenses));
  const periodLabel = start => weekly ? formatDate(start) : formatMonth(start);
  return <>
    <div className="dash-key"><span className="fixed">Estimated fixed</span><span className="variable">Other spending</span></div>
    {periods.map(({ start, fixed, variable, expenses }) => <div className="dash-cost-row" key={start}>
      <span>{periodLabel(start)}</span>
      <Track max={max} values={[[fixed, 'fixed'], [variable, 'variable']]}
        label={`Estimated fixed ${money(fixed)}, other spending ${money(variable)}`} />
      <b>{money(expenses)}</b>
    </div>)}
    <details className="dash-details"><summary>View {weekly ? 'weekly' : 'monthly'} figures</summary>
      <FigureTable label="Spending by period" columns={[weekly ? 'Week starting' : 'Month', 'Estimated fixed', 'Other', 'Total']}
        rows={periods.map(p => [p.start, periodLabel(p.start), money(p.fixed), money(p.variable), money(p.expenses)])} />
    </details>
  </>;
}

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function Spending({ periods, summary, weekly, periodLabel }) {
  const [byWeekday, setByWeekday] = useState(false);
  return <section className="dash-two dash-spending" aria-label="Spending and costs">
    <Card title={weekly ? 'Spending by week' : 'Fixed and variable costs over time'}
      action={weekly && <span className="dash-meta">Mon–Sun</span>}>
      {weekly && <div className="dash-segments" role="group" aria-label="Weekly spending view">
        <button aria-pressed={!byWeekday} onClick={() => setByWeekday(false)}>Fixed vs variable</button>
        <button aria-pressed={byWeekday} onClick={() => setByWeekday(true)}>Compare weekdays</button>
      </div>}
      {periods.length === 0 ? <p className="dash-meta">No activity for this period.</p> : weekly && byWeekday
        ? <FigureTable label="Daily spending by week" columns={['Week starting', ...weekdays]}
          rows={periods.map(({ start, entries }) => [start, formatDate(start), ...weekdays.map((_, index) => {
            const day = shiftDays(start, index);
            return money(entries.reduce((total, entry) => entry.date === day && entry.amt < 0 ? total - entry.amt : total, 0));
          })])} />
        : <CostRows periods={periods} weekly={weekly} />}
    </Card>
    <Card title="Fixed vs variable costs" action={<span className="dash-meta">{periodLabel}</span>}>
      <p className="dash-value">{money(summary.expenses)}</p>
      <p className="dash-meta">Total expenses in this period</p>
      <div className="dash-cost-track"><Track max={summary.expenses}
        values={[[summary.fixed, 'fixed'], [summary.variable, 'variable']]} label="Estimated fixed and other spending" /></div>
      <Facts values={[
        ['Estimated fixed costs', money(summary.fixed)],
        ['Other spending', money(summary.variable)],
      ]} />
      <p className="dash-meta dash-note">Fixed costs are estimated from similarly priced monthly transactions.</p>
    </Card>
  </section>;
}

export function Dashboard({ onNavigate }) {
  const { txns, accounts, catMap, budgets } = useApp();
  const [period, setPeriod] = useState({ months: 1 });
  const [expanded, setExpanded] = useState(null);
  const today = todayISO();
  const { months } = period;
  const range = months ? getMonths(today, months) : period;
  const { from, to } = range;
  const days = daysInRange(from, to);
  const previousEnd = shiftDays(from, -1);
  const previousStart = range.priorFrom ?? shiftDays(from, -days);
  const comparisonEnd = months
    ? [shiftDays(previousStart, days - 1), previousEnd].sort()[0]
    : previousEnd;
  const weekly = days <= 31;
  const currentMonth = months === 1 || (from === getMonths(today, 1).from && to === today);
  const title = months === 1 ? formatMonth(from) : months === 3 ? 'Quarter ending ' + formatMonth(to)
    : months ? `Last ${months} months` : 'Custom period';

  const posted = useMemo(() => txns.filter(row => !row.pending_import && Number.isFinite(row.amt)), [txns]);
  // Exclude categorised transfers (asset/liability movements), while keeping uncategorised bank activity visible.
  const activity = posted.filter(row => !catMap[row.cat] || ['income', 'expense'].includes(catMap[row.cat].t));
  const selected = filterByDateRange(activity, from, to);
  const recurring = recurringExpenses(activity, getMonths(to, 6).from, to);
  const summary = activitySummary(selected, recurring);
  const previous = activitySummary(filterByDateRange(activity, previousStart, comparisonEnd), recurring);
  const periods = buildInsights(selected, weekly, recurring);
  const balances = accountBalances(accounts, posted, to);
  const worth = sumBalances(balances);
  const openingWorth = sumBalances(accountBalances(accounts, posted, previousEnd));
  const cashAccounts = balances.filter(({ account }) => liquid(account));
  const cash = sumBalances(cashAccounts);
  const duration = budgetMonths(from, to);
  const runway = cashAccounts.length > 0 && summary.expenses > 0 ? Math.max(0, cash) / (summary.expenses / duration) : null;

  const forecastStart = getMonths(to, 4).from;
  const forecastEnd = shiftDays(getMonths(to, 1).from, -1);
  const baseline = activitySummary(filterByDateRange(activity, forecastStart, forecastEnd), recurring);
  const forecast = baseline.income || baseline.expenses ? baseline.net / 3 : null;
  const budgetEntries = Array.isArray(budgets)
    ? new Map(budgets.map(row => [row.category_id, row.monthly_amount ?? row.amount]))
    : new Map(Object.entries(budgets || {}));
  const spending = new Map();
  for (const row of selected) {
    if (row.amt < 0) spending.set(row.cat, (spending.get(row.cat) || 0) - row.amt);
    if (row.amt > 0 && catMap[row.cat]?.t === 'expense') {
      spending.set(row.cat, (spending.get(row.cat) || 0) - row.amt);
    }
  }
  const targets = [...budgetEntries].filter(([id, value]) => catMap[id]?.t === 'expense' && Number(value) > 0)
    .map(([id, value]) => ({
      id, name: catMap[id].l, spent: spending.get(id) || 0,
      limit: Number(value) * (currentMonth || months ? months ?? 1 : duration),
    }));
  const totalBudget = targets.reduce((total, target) => total + target.limit, 0);
  const tracked = targets.reduce((total, target) => total + target.spent, 0);
  const targetCategories = new Set(targets.map(target => target.id));
  const trackedFixed = Math.min(Math.max(tracked, 0),
    activitySummary(selected.filter(row => targetCategories.has(row.cat)), recurring).fixed);
  const displayedSpend = Math.max(0, Math.min(tracked, totalBudget));
  const fixedSegment = Math.min(trackedFixed, displayedSpend);
  const worthChange = worth - openingWorth;
  const worthChangePercent = openingWorth !== 0 ? worthChange / Math.abs(openingWorth) * 100 : null;
  const setRange = value => { setPeriod(value); setExpanded(null); };
  const open = name => setExpanded(current => current === name ? null : name);
  const openProps = name => ({
    type: 'button', className: 'card dash-tile', 'aria-expanded': expanded === name,
    'aria-controls': 'dash-' + name, onClick: () => open(name),
  });
  const recurringRows = currentMonth ? [...new Map(filterByDateRange(activity, getMonths(to, 6).from, to)
    .filter(row => row.amt < 0 && recurring.has(merchant(row)))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(row => [merchant(row), row])).values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3) : [];
  const worthDates = expanded === 'worth' ? [...new Set([from, ...buildInsights(filterByDateRange(posted, from, to), weekly, recurring)
    .map(bucket => bucket.entries.reduce((latest, row) => row.date > latest ? row.date : latest, from)), to])].sort() : [];

  return <main className="dash">
    <h1>{title}</h1>
    <PeriodControls from={from} to={to} months={months} onChange={setRange} />

    {currentMonth && <section className="dash-hero" aria-label="Monthly budget">
      <Card title={`Remaining in ${formatMonth(from).split(' ')[0]} budgets`}>
        {totalBudget > 0 ? <>
          <p className={`dash-hero-value ${tone(totalBudget - tracked) || ''}`}>{money(totalBudget - tracked)}</p>
          <p className="dash-meta">Across tracked expense accounts to {formatDate(to)}</p>
          <div className="dash-hero-track">
            <Track max={totalBudget} values={[[fixedSegment, 'fixed'], [displayedSpend - fixedSegment, tone(totalBudget - tracked) ? 'over' : 'accent']]}
              label={`${money(tracked)} spent of ${money(totalBudget)} budget`} />
            <p className="dash-track-ends dash-meta"><span>{money(0)}</span><span>{money(tracked)} spent of {money(totalBudget)}</span></p>
            <div className="dash-key">
              <span className="fixed">Estimated fixed {money(trackedFixed)}</span>
              <span className="in">Other tracked spending {money(tracked - trackedFixed)}</span>
            </div>
          </div>
        </> : <p className="dash-meta">Set monthly targets in <LinkButton onClick={() => onNavigate('budgets')}>Budgets</LinkButton>.</p>}
        <div className="dash-hero-facts"><Facts values={[
          ['Money in', money(summary.income), 'pos'],
          ['Money out', money(summary.expenses)],
          ['Net for month', money(summary.net, true), tone(summary.net)],
        ]} /></div>
      </Card>
      <Card title="Recurring expenses" action={<span className="dash-meta">Last recorded</span>}>
        {recurringRows.length ? recurringRows.map(row => <div className="dash-bill" key={row.id}>
          <time dateTime={row.date}>{formatDate(row.date)}</time>
          <span>{row.payee || row.desc || 'Expense'}</span>
          <strong>{money(-row.amt)}</strong>
        </div>) : <p className="dash-meta">No monthly recurring expenses detected.</p>}
      </Card>
    </section>}

    <section className="dash-outlook" aria-label="Financial health">
      <button {...openProps('worth')}>
        <span className="dash-tile-title">Net worth</span>
        <span className={`dash-value ${tone(worth) || ''}`}>{balances.length ? money(worth) : '—'}</span>
        <span className="dash-meta">As at {formatDate(to)}</span>
        {balances.length > 0 && <>
          <strong className={worthChange > 0 ? 'pos' : tone(worthChange)}>
            {money(worthChange, true)}
            {worthChangePercent !== null && ` (${worthChangePercent > 0 ? '+' : worthChangePercent < 0 ? '−' : ''}${Math.abs(worthChangePercent).toFixed(1)}%)`}
          </strong>
          <span className="dash-meta">Tracked accounts at {formatDate(previousEnd)} · {money(openingWorth)}</span>
        </>}
      </button>
      <button {...openProps('summary')}>
        <span className="dash-tile-title">Period summary</span>
        <span className="dash-summary-tile"><span className="dash-summary-facts">
          <span>Income<strong className="pos">{money(summary.income)}</strong></span>
          <span>Expenses<strong>{money(summary.expenses)}</strong></span>
          <span>Savings rate<strong>{savings(summary)}</strong></span>
        </span><RunwayDial months={runway} /></span>
      </button>
      <button {...openProps('projection')}>
        <span className="dash-tile-title">Cashflow projection</span>
        {forecast === null ? <span className="dash-value">—</span> : <ProjectionRing baseline={baseline} forecast={forecast} />}
        <span className="dash-meta">{forecast === null ? 'No activity in the last three completed months' : 'Estimated net movement over the next 6 months'}</span>
      </button>
      <div id="dash-worth" className="dash-panel" hidden={expanded !== 'worth'}>
        {expanded === 'worth' && <Card title="Net worth over the selected period"
          action={<LinkButton onClick={() => onNavigate('balance')}>Balance sheet</LinkButton>}>
          {balances.length ? <Trend label="Tracked account net worth" points={worthDates.map(day =>
            [formatDate(day), sumBalances(accountBalances(accounts, posted, day))])} />
            : <p className="dash-meta">No bank accounts at the end of this period.</p>}
        </Card>}
      </div>
      <div id="dash-summary" className="dash-panel" hidden={expanded !== 'summary'}>
        {expanded === 'summary' && <Card title="Inflows and outflows" action={<span className="dash-meta">{rangeLabel(from, to)}</span>}>
          <Facts values={[
            ['Cash available', money(cash), tone(cash)],
            ['Average monthly income', money(summary.income / duration), 'pos'],
            ['Average monthly expenses', money(summary.expenses / duration)],
          ]} />
          <p className="dash-meta dash-note">Cash runway uses transaction and savings accounts less credit card debt. It excludes investments and assumes income stops.</p>
          {periods.length > 0 ? <>
          <div className="dash-key"><span className="in">Inflows</span><span className="out">Outflows</span><span className="net">Net outflows</span></div>
          <MovementChart periods={periods} />
          <FigureTable label="Inflows and outflows" columns={['Period', 'Inflows', 'Outflows', 'Net outflows']}
            rows={periods.map(p => [p.start, weekly ? formatDate(p.start) : formatMonth(p.start),
              money(p.income), money(p.expenses), money(-p.net)])} />
          </> : <p className="dash-meta">No activity for this period.</p>}
        </Card>}
      </div>
      <div id="dash-projection" className="dash-panel" hidden={expanded !== 'projection'}>
        {expanded === 'projection' && <Card title="Cashflow projection" action={<span className="dash-meta">Next 6 months</span>}>
          {forecast !== null && <Trend label="Projected net movement" points={Array.from({ length: 7 }, (_, index) => {
            const date = new Date(to.slice(0, 7) + '-01T00:00:00Z');
            date.setUTCMonth(date.getUTCMonth() + index);
            return [formatMonth(date.toISOString().slice(0, 10)), forecast * index];
          })} />}
          <p className="dash-meta dash-note">Projection uses average recorded cash activity in the three completed months before {formatMonth(to)}.</p>
        </Card>}
      </div>
    </section>

    <Spending periods={periods} summary={summary} weekly={weekly} periodLabel={rangeLabel(from, to)} />

    <section aria-labelledby="dash-accounts">
      <div className="dash-card-header">
        <h2 id="dash-accounts">Bank accounts</h2><LinkButton onClick={() => onNavigate('accounts')}>Manage accounts</LinkButton>
      </div>
      <p className="dash-meta dash-note">As at {formatDate(to)}</p>
      <div className="dash-accounts">
        {balances.length === 0 && <p className="dash-meta">No bank accounts at the end of this period.</p>}
        {balances.map(({ account, balance }) => <Card key={account.id} title={account.name}>
          <Facts values={[[ 'Book balance', money(balance), ['credit_card', 'loan'].includes(account.type) ? undefined : tone(balance) ]]} />
        </Card>)}
      </div>
    </section>

    <section className="dash-two" aria-label="Budgets and prior period">
      <Card title={currentMonth ? formatMonth(from).split(' ')[0] + ' budgets' : 'Budgets'}
        action={<LinkButton onClick={() => onNavigate('budgets')}>Edit</LinkButton>}>
        {targets.length === 0 && <p className="dash-meta">No budgets set.</p>}
        {targets.map(target => <div className="dash-cost-row" key={target.id}>
          <span>{target.name}</span>
          <Track max={target.limit} values={[[target.spent, target.spent > target.limit ? 'over' : 'accent']]}
            label={`${money(target.spent)} of ${money(target.limit)}`} />
          <b className={tone(target.limit - target.spent)}>{money(target.spent)} of {money(target.limit)}</b>
        </div>)}
      </Card>
      <Card title={months === 1 ? 'Prior month' : 'Prior period'}
        action={<LinkButton onClick={() => onNavigate('pl')}>Profit &amp; loss</LinkButton>}>
        <FinanceFacts summary={previous} />
        <p className="dash-meta dash-note">{rangeLabel(previousStart, comparisonEnd)}</p>
      </Card>
    </section>
  </main>;
}
