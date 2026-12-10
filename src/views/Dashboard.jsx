import { useId, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { newId, useObligations, useOrgSetting } from '../hooks/useOrgSetting';
import { ObligationModal } from '../components/layout/QuickAdd';
import { SettlementModal } from '../components/layout/SettlementModal';
import { TransactionModal } from './Banking/TransactionModal';
import { includeUnpostedAllocations } from './Reports/reportHelpers';
import { buildBSFromJournals, filterByDateRange } from '../utils/helpers';
import {
  accountBalances, activitySummary, budgetMonths, buildInsights, daysInRange, formatDate,
  formatMonth, getMonths, liquid, merchant, nextMonth, previousMonth, recurringExpenses, shiftDays, todayISO,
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
function journalNetAssets(ledger, catMap, accountMap) {
  const sum = lines => lines.reduce((total, line) =>
    catMap[line.id] && !accountMap[line.id] ? total + line.net : total, 0);
  return sum(ledger.assetLines) - sum(ledger.liabilityLines);
}
const dayMonth = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const shortMonth = new Intl.DateTimeFormat('en-AU', { month: 'short', timeZone: 'UTC' });
const dayLabel = day => dayMonth.format(new Date(day + 'T00:00:00Z'));
const compactMonth = day => shortMonth.format(new Date(day + 'T00:00:00Z'));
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

function PeriodControls({ from, to, months, today, onChange }) {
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
        <label>From<input type="date" name="from" min="2000-01-01" max={today} defaultValue={from} required /></label>
        <label>To<input type="date" name="to" min="2000-01-01" max={today} defaultValue={to} required /></label>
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
  const arc = 'M 39.09 140.91 A 72 72 0 1 1 140.91 140.91';
  return <span className="dash-dial">
    <svg viewBox="0 -8 180 172" aria-hidden="true">
      {['low', 'caution', 'ready', 'high'].map((segment, index) =>
        <path key={segment} className={segment} d={arc} pathLength="18"
          strokeDasharray="4.5 18" strokeDashoffset={-index * 4.5} />)}
      <path className="target" d={arc} pathLength="18" strokeDasharray=".6 18" strokeDashoffset="-5.7" />
      {months !== null && <polygon className="needle" points="162,90 148,84 148,96"
        transform={`rotate(${135 + Math.min(18, months) * 15} 90 90)`} />}
      <text className="dial-value" x="90" y="88" textAnchor="middle">{value}</text>
      <text className="dial-caption" x="90" y="103" textAnchor="middle">months without income</text>
      {[[30, 155, '0'], [8, 55, '4.5'], [90, 3, '9'], [170, 55, '13.5'], [150, 155, '18']]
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

const compactMoney = value => (value < 0 ? '−' : '') + (Math.abs(value) >= 1000
  ? '$' + Number((Math.abs(value) / 1000).toFixed(Math.abs(value) >= 100000 ? 0 : 1)) + 'k'
  : currency.format(Math.round(Math.abs(value))));

function niceScale(values) {
  const low = Math.min(...values);
  const high = Math.max(low + 1, ...values);
  const step = 10 ** Math.floor(Math.log10(Math.max(1, (high - low) / 3)));
  const floor = Math.floor(low / step) * step;
  const interval = Math.max(step, Math.ceil((high - floor) / (3 * step)) * step);
  return { floor, ceiling: floor + 3 * interval, interval };
}

function smoothPath(points) {
  if (!points.length) return '';
  return 'M ' + points[0].join(',') + points.slice(1).map(([x, y], index) => {
    const [priorX, priorY] = points[index];
    const middle = (priorX + x) / 2;
    return ` C ${middle},${priorY} ${middle},${y} ${x},${y}`;
  }).join('');
}

const WORTH_HEIGHT = 220;

function WorthTrend({ points }) {
  const gradient = useId();
  const last = points.length - 1;
  const [active, setActive] = useState(last);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const [range, setRange] = useState(null);
  const drag = useRef(null);
  const amounts = points.map(point => point[1]);
  const { floor, ceiling, interval } = niceScale(amounts);
  const x = index => last > 0 ? index / last * 600 : 300;
  const y = value => (ceiling - value) / (ceiling - floor) * WORTH_HEIGHT;
  const coordinates = amounts.map((value, index) => [x(index), y(value)]);
  const line = smoothPath(coordinates);
  const base = floor < 0 && ceiling > 0 ? y(0) : WORTH_HEIGHT;
  const area = `${line} L ${x(last)},${base} L ${x(0)},${base} Z`;
  const [left, right] = range ? [Math.min(...range), Math.max(...range)] : [null, null];
  const comparing = range && left !== right;
  const segment = comparing ? smoothPath(coordinates.slice(left, right + 1)) : '';
  const change = comparing ? amounts[right] - amounts[left] : 0;
  const changeTone = change > 0.005 ? 'pos' : change < -0.005 ? 'neg' : 'neutral';
  const pointAt = event => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return Math.min(last, Math.max(0, Math.round((event.clientX - bounds.left) / bounds.width * last)));
  };
  const percent = index => (last > 0 ? index / last * 100 : 50) + '%';
  function onKeyDown(event) {
    const steps = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -7, PageUp: 7 };
    let next = active;
    if (event.key in steps) next = Math.min(last, Math.max(0, active + steps[event.key]));
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape') { setRange(null); return; }
    else return;
    event.preventDefault();
    setRange(current => event.shiftKey ? [current ? current[0] : active, next] : null);
    setActive(next);
  }
  const ticks = [0, 1, 2, 3].map(index => ceiling - index * interval);
  const readout = comparing ? <>
    <span>{points[left][0]} · {money(amounts[left])} → {points[right][0]} · {money(amounts[right])}</span>
    <strong className={changeTone === 'neutral' ? undefined : changeTone}>
      {money(change, true)}{amounts[left] !== 0 && ` (${change >= 0 ? '+' : '−'}${Math.abs(change / Math.abs(amounts[left]) * 100).toFixed(1)}%)`}
    </strong>
  </> : <>
    <span>{points[active][0]}</span><strong>{money(amounts[active])}</strong>
  </>;
  return <>
    <div className="dash-worth-plot">
      <div className="dash-worth-scale" aria-hidden="true">{ticks.map(value => <span key={value}>{compactMoney(value)}</span>)}</div>
      <div>
        <div className="dash-worth-surface" tabIndex={0} role="slider" aria-label="Net worth by date. Use arrow keys to move, Shift with arrow keys to compare."
          aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={active + 1}
          aria-valuetext={`${points[active][0]}, ${money(amounts[active])}`}
          onKeyDown={onKeyDown} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onPointerEnter={() => setHovering(true)}
          onPointerLeave={() => { if (drag.current === null) setHovering(false); }}
          onPointerDown={event => {
            const index = pointAt(event);
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = event.pointerId;
            setActive(index);
            setRange([index, index]);
          }}
          onPointerMove={event => {
            const index = pointAt(event);
            setActive(index);
            if (drag.current === event.pointerId) setRange(current => [current[0], index]);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
            setRange(current => current && current[0] === current[1] ? null : current);
          }}>
          <svg viewBox={`0 0 600 ${WORTH_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id={gradient + 'base'} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="var(--a)" stopOpacity=".2" /><stop offset="1" stopColor="var(--a)" stopOpacity="0" />
              </linearGradient>
              <linearGradient id={gradient + 'range'} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".28" /><stop offset="1" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map(value => <line key={value} className="grid" x1="0" x2="600" y1={y(value)} y2={y(value)} />)}
            {floor < 0 && ceiling > 0 && <line className="zero" x1="0" x2="600" y1={y(0)} y2={y(0)} />}
            <path className="fill" fill={`url(#${gradient}base)`} d={area} />
            <path className="line" d={line} />
            {comparing && <g className={`range ${changeTone}`}>
              <path fill={`url(#${gradient}range)`} d={`${segment} L ${x(right)},${base} L ${x(left)},${base} Z`} />
              <path className="range-line" d={segment} />
            </g>}
          </svg>
          {comparing && [left, right].map(index => <i key={index} className="dash-worth-anchor" style={{ '--x': percent(index) }} />)}
          {(hovering || focused || comparing) && <i className="dash-worth-crosshair"
            style={{ '--x': percent(active), '--y': y(amounts[active]) / WORTH_HEIGHT * 100 + '%' }} />}
          {hovering && !comparing && <span className="dash-chart-value" style={{ '--x': percent(active) }}>
            <span>{points[active][0]}</span><b>{money(amounts[active])}</b>
          </span>}
        </div>
        <div className="dash-worth-labels" aria-hidden="true"><span>{points[0][0]}</span><span>{points.at(-1)[0]}</span></div>
      </div>
    </div>
    <p className="dash-chart-readout" aria-live="polite">{readout}</p>
    <p className="dash-meta">Drag across the chart to compare two dates.</p>
    <details className="dash-details"><summary>View figures</summary>
      <FigureTable label="Net worth" columns={['Date', 'Net worth']}
        rows={points.map(([day, value]) => [day, day, money(value)])} />
    </details>
  </>;
}

function MovementChart({ periods, weekly }) {
  const [active, setActive] = useState(0);
  const selected = periods[active] ?? periods[0];
  const label = start => weekly ? dayLabel(start) : formatMonth(start);
  const high = Math.max(1, ...periods.flatMap(item => [item.income, item.expenses]));
  const low = Math.min(0, ...periods.map(item => -item.net));
  const percent = amount => amount / (high - low) * 100;
  return <>
    <div className="dash-movement">
      {periods.map(({ start, income, expenses, net }, index) => <button type="button" className="dash-movement-group" key={start}
        aria-label={label(start)} aria-pressed={selected.start === start} onFocus={() => setActive(index)} onClick={() => setActive(index)}
        style={{ '--zero': `${percent(-low)}%` }}>
        {[[income, 'in'], [expenses, 'out'], [-net, 'net']].map(([value, name]) => <i className={name} key={name}
          style={{ bottom: `${percent(Math.min(0, value) - low)}%`, height: `${percent(Math.abs(value))}%` }} />)}
      </button>)}
    </div>
    <p className="dash-chart-readout" aria-live="polite">
      <span>{label(selected.start)} · Inflows {money(selected.income)} · Outflows {money(selected.expenses)}</span>
      <strong>Net outflows {money(-selected.net, true)}</strong>
    </p>
  </>;
}

function projectionSeries(rows, catMap) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.amt) continue;
    const inbound = row.amt > 0;
    const key = `${inbound}:${row.cat || ''}`;
    const group = groups.get(key) ?? {
      key, inbound, amount: 0, label: catMap[row.cat]?.l || (inbound ? 'Other inflows' : 'Other outflows'),
    };
    group.amount += row.amt;
    groups.set(key, group);
  }
  const split = inbound => {
    const sorted = [...groups.values()].filter(row => row.inbound === inbound)
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    if (sorted.length <= 3) return sorted;
    return [...sorted.slice(0, 2), {
      key: String(inbound), label: inbound ? 'Other inflows' : 'Other outflows',
      amount: sorted.slice(2).reduce((total, row) => total + row.amount, 0),
    }];
  };
  return [...split(true), ...split(false)].map((row, index) => ({ ...row, colour: `series-${index}` }));
}

const DEFAULT_PLAN = [
  { id: 'investments', name: 'Investments', share: 35 },
  { id: 'offset', name: 'Offset', share: 30 },
  { id: 'cash', name: 'Cash savings', share: 25 },
  { id: 'buffer', name: 'Bills buffer', share: 10 },
];
const HORIZON = 6;

// Split the surplus in whole cents so the pieces always add back to the total.
function allocate(plan, surplus) {
  const total = Math.round(Math.max(0, surplus) * 100);
  let cumulative = 0;
  let allocated = 0;
  return plan.map((item, index) => {
    const start = cumulative;
    cumulative += Number(item.share) || 0;
    const through = Math.round(total * cumulative / 100);
    const value = (through - allocated) / 100;
    allocated = through;
    return { ...item, start, value, colour: `series-${index % 6}` };
  });
}

function AllocationRing({ pieces, surplus }) {
  return <span className="dash-allocation">
    <span className="dash-allocation-key dash-projection-key">
      {pieces.map(piece => <span className={piece.colour} key={piece.id}>{piece.name}</span>)}
    </span>
    <span className="dash-ring">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {pieces.map(piece => <circle key={piece.id} cx="50" cy="50" r="40" pathLength="100" className={piece.colour}
          strokeDasharray={`${piece.share} 100`} strokeDashoffset={-piece.start}>
          <title>{`${piece.name} · ${piece.share}% · ${money(piece.value)}`}</title>
        </circle>)}
      </svg>
      <strong className="pos">{money(surplus)}</strong>
    </span>
    <span className="dash-sr">{pieces.map(piece => `${piece.name} ${piece.share}%, ${money(piece.value)}`).join('; ')}</span>
  </span>;
}

function SurplusPlan({ plan, onSave, surplus, accounts }) {
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const pieces = allocate(plan, surplus);
  const accountName = id => accounts.find(account => account.id === id)?.name;
  const total = draft ? draft.reduce((sum, item) => sum + (Number(item.share) || 0), 0) : 100;
  const valid = draft && Math.abs(total - 100) < 0.001 && draft.every(item => item.name.trim()) && draft.length > 0;
  const edit = (index, change) => setDraft(rows => rows.map((row, at) => at === index ? { ...row, ...change } : row));
  async function save() {
    setSaving(true);
    try {
      await onSave(draft.map(item => ({ ...item, name: item.name.trim(), share: Number(item.share) })));
      setDraft(null);
    } catch (failure) {
      setError(failure.message);
    }
    setSaving(false);
  }
  return <div className="dash-surplus">
    <header className="dash-card-header">
      <h3>Where the surplus goes</h3>
      {!draft && <LinkButton onClick={() => { setError(''); setDraft(plan.map(item => ({ ...item }))); }}>Edit plan</LinkButton>}
    </header>
    <p className="dash-meta">{surplus > 0
      ? `${money(surplus)} projected surplus over the next ${HORIZON} months`
      : 'No surplus is projected, so nothing is allocated yet.'}</p>
    {!draft ? <div className="dash-surplus-rows">
      {pieces.map(piece => <div key={piece.id} className="dash-surplus-row">
        <span className={`dash-swatch ${piece.colour}`} aria-hidden="true" />
        <span>{piece.name}{piece.accountId && accountName(piece.accountId) &&
          <small className="dash-meta">→ {accountName(piece.accountId)}</small>}</span>
        <span className="dash-meta">{piece.share}%</span>
        <span>{money(piece.value / HORIZON)}<small className="dash-meta">/mo</small></span>
        <b>{money(piece.value)}</b>
      </div>)}
    </div> : <div className="dash-surplus-edit">
      {draft.map((item, index) => <div key={item.id} className="dash-surplus-edit-row">
        <input aria-label="Destination" value={item.name} onChange={event => edit(index, { name: event.target.value })} />
        <select aria-label={`Account for ${item.name || 'destination'}`} value={item.accountId || ''}
          onChange={event => edit(index, { accountId: event.target.value || null })}>
          <option value="">No account</option>
          {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
        </select>
        <label className="dash-share"><input type="number" min="0" max="100" step="1" aria-label={`Share for ${item.name || 'destination'}`}
          value={item.share} onChange={event => edit(index, { share: event.target.value })} />%</label>
        <button type="button" className="btn-ghost" aria-label={`Remove ${item.name || 'destination'}`}
          onClick={() => setDraft(rows => rows.filter((_, at) => at !== index))}>×</button>
      </div>)}
      <div className="dash-surplus-actions">
        <button type="button" className="btn btn-sm" onClick={() => setDraft(rows => [...rows, { id: newId(), name: '', share: 0 }])}>Add destination</button>
        <span className={`dash-meta ${Math.abs(total - 100) < 0.001 ? '' : 'dash-attn'}`}>Total {total}% {Math.abs(total - 100) >= 0.001 && '· must equal 100%'}</span>
        <span className="dash-surplus-spacer" />
        <button type="button" className="btn btn-sm" onClick={() => setDraft(null)}>Cancel</button>
        <button type="button" className="btn btn-sm btn-a" disabled={!valid || saving} onClick={save}>{saving ? 'Saving…' : 'Save plan'}</button>
      </div>
      {error && <p className="dash-attn" role="alert">{error}</p>}
    </div>}
  </div>;
}

function ForecastChart({ asAt, baseline, series }) {
  const [active, setActive] = useState(0);
  const dates = [];
  let date = getMonths(asAt, 1).from;
  for (let index = 0; index < 6; index++) {
    date = nextMonth(date);
    dates.push(date);
  }
  const inflows = baseline.income / 3;
  const outflows = baseline.expenses / 3;
  const bound = Math.max(inflows, outflows);
  const span = bound * 2;
  const zero = 50;
  return <>
    <div className="dash-key dash-projection-key">
      {series.map(row => <span className={row.colour} key={row.key}>{row.label}</span>)}
      <span className="net-line">Net cash</span>
    </div>
    <div className="dash-forecast-grid" style={{
      '--forecast-zero': `${zero}%`, '--forecast-net': `${zero - (inflows - outflows) / span * 100}%`,
    }}>
      {dates.map((date, index) => <div key={date}>
        <button type="button" aria-pressed={active === index} aria-label={formatMonth(date)}
          onFocus={() => setActive(index)} onClick={() => setActive(index)}>
          <span className="dash-forecast-in" style={{ height: `${inflows / span * 100}%` }}>
            {series.filter(row => row.amount > 0).map(row => <i key={row.key} className={row.colour} style={{ flexGrow: row.amount }} />)}
          </span>
          <span className="dash-forecast-out" style={{ height: `${outflows / span * 100}%` }}>
            {series.filter(row => row.amount < 0).map(row => <i key={row.key} className={row.colour} style={{ flexGrow: -row.amount }} />)}
          </span>
          <i className="dash-forecast-point" />
        </button>
        <span className="dash-meta">{compactMonth(date)}</span>
      </div>)}
    </div>
    <p className="dash-chart-readout" aria-live="polite">
      <span>{formatMonth(dates[active])} · Inflows {money(inflows)} · Outflows {money(outflows)}</span>
      <strong className={tone(inflows - outflows)}>Net {money(inflows - outflows, true)}</strong>
    </p>
    <details className="dash-details"><summary>View projected monthly amounts</summary>
      <FigureTable label="Projected monthly amounts" columns={['Category', 'Estimate']}
        rows={series.map(row => [row.key, row.label, money(row.amount / 3, true)])} />
    </details>
  </>;
}

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const costColumns = ['Period', 'Estimated fixed', 'Variable', 'Total'];
const costCells = period => [money(period.fixed), money(period.variable), money(period.expenses)];

function dailySpending(week, recurring, from, to) {
  return weekdays.map((_, index) => {
    const day = shiftDays(week.start, index);
    return day >= from && day <= to
      ? { day, ...activitySummary(week.entries.filter(row => row.date === day), recurring) }
      : null;
  });
}

function CostRows({ periods, weekly, summary, recurring, from, to }) {
  const max = Math.max(1, ...periods.map(period => period.expenses));
  const periodLabel = start => weekly ? dayLabel(start) + ' – ' + dayLabel(shiftDays(start, 6)) : formatMonth(start);
  const rows = periods.map(period => [period.start, periodLabel(period.start), ...costCells(period)]);
  return <>
    {!weekly && <Facts values={costColumns.slice(1).map((label, index) => [label, costCells(summary)[index]])} />}
    <div className="dash-key"><span className="fixed">Estimated fixed</span><span className="variable">Variable costs</span></div>
    {weekly ? periods.map(period => <details key={period.start} className="dash-week">
      <summary className="dash-cost-row">
        <span>{periodLabel(period.start)}</span>
        <Track max={max} values={[[period.fixed, 'fixed'], [period.variable, 'variable']]}
          label={`Estimated fixed ${money(period.fixed)}, variable costs ${money(period.variable)}`} />
        <b>{money(period.expenses)}</b>
      </summary>
      <FigureTable label="Daily spending" columns={costColumns}
        rows={dailySpending(period, recurring, from, to).filter(Boolean).map(day => [day.day, dayLabel(day.day), ...costCells(day)])} />
    </details>) : <div className="dash-month-bars" aria-hidden="true">
      {periods.map(period => <div key={period.start}>
        <div className="dash-month-bar">
          <i className="fixed" style={{ height: `${period.fixed / max * 100}%` }} />
          <i className="variable" style={{ height: `${period.variable / max * 100}%` }} />
        </div><span>{periods.length <= 6 || periods.indexOf(period) % Math.ceil(periods.length / 6) === 0 ? compactMonth(period.start) : ''}</span>
      </div>)}
    </div>}
    <p className="dash-meta dash-note">Totals include activity within the selected dates.</p>
    <details className="dash-details"><summary>View {weekly ? 'weekly' : 'monthly'} figures</summary>
      <FigureTable label="Spending by period" columns={costColumns} rows={rows} />
    </details>
  </>;
}

function WeekdayComparison({ periods, recurring, from, to }) {
  const weeks = periods.map(period => dailySpending(period, recurring, from, to));
  const days = weeks.flat().filter(Boolean);
  const peak = days.reduce((best, day) => day.variable > best.variable ? day : best, days[0]);
  const [selected, setSelected] = useState(null);
  const active = days.find(day => day.day === selected) ?? peak;
  const max = Math.max(1, peak.variable);
  return <>
    <div className="dash-key dash-projection-key">{periods.map((week, index) =>
      <span className={`series-${index}`} key={week.start}>Week of {dayLabel(week.start)}</span>)}</div>
    <div className="dash-weekday-chart">{weekdays.map((label, dayIndex) => <div key={label}>
      <div className="dash-weekday-bars">{weeks.map((week, index) => {
        const day = week[dayIndex];
        if (!day) return <span key={periods[index].start} />;
        return <button key={day.day} type="button" aria-pressed={active.day === day.day}
          aria-label={`${formatDate(day.day)}, ${money(day.variable)} variable spending`}
          className={`series-${index}`} onFocus={() => setSelected(day.day)} onClick={() => setSelected(day.day)}>
          <i style={{ height: `${day.variable / max * 100}%` }} />
        </button>;
      })}</div><span>{label}</span>
    </div>)}</div>
    <p className="dash-chart-readout" aria-live="polite"><span>{formatDate(active.day)} · Variable spending</span>
      <strong>{money(active.variable)}</strong></p>
    <details className="dash-details"><summary>View weekday figures</summary>
      <FigureTable label="Daily spending by week" columns={['Day', ...periods.map(week => dayLabel(week.start))]}
        rows={weekdays.map((label, index) => [label, label, ...weeks.map(week => week[index] ? money(week[index].variable) : '—')])} />
    </details>
  </>;
}

function Spending({ periods, summary, weekly, from, to, recurring }) {
  const [byWeekday, setByWeekday] = useState(false);
  const share = summary.expenses > 0 ? Math.round(summary.fixed / summary.expenses * 100) : 0;
  return <section className="dash-two dash-spending" aria-label="Spending and costs">
    <Card title={weekly ? 'Spending by week' : 'Fixed and variable costs over time'}
      action={<span className="dash-meta">{weekly ? 'Mon–Sun' : rangeLabel(from, to)}</span>}>
      {weekly && <div className="dash-segments" role="group" aria-label="Weekly spending view">
        <button aria-pressed={!byWeekday} onClick={() => setByWeekday(false)}>Fixed vs variable</button>
        <button aria-pressed={byWeekday} onClick={() => setByWeekday(true)}>Compare weekdays</button>
      </div>}
      {periods.length === 0 ? <p className="dash-meta">No activity for this period.</p> : weekly && byWeekday
        ? <WeekdayComparison periods={periods} recurring={recurring} from={from} to={to} />
        : <CostRows periods={periods} weekly={weekly} summary={summary} recurring={recurring} from={from} to={to} />}
    </Card>
    <Card title="Fixed vs variable costs" action={<span className="dash-meta">{rangeLabel(from, to)}</span>}>
      <p className="dash-value">{money(summary.expenses)}</p>
      <p className="dash-meta">Total expenses in this period</p>
      <div className="dash-cost-track"><Track max={summary.expenses}
        values={[[summary.fixed, 'fixed'], [summary.variable, 'variable']]} label="Estimated fixed and variable spending" /></div>
      <div className="dash-key dash-cost-split">
        <span className="fixed">Estimated fixed costs · {share}% <strong>{money(summary.fixed)}</strong></span>
        <span className="variable">Variable costs · {summary.expenses ? 100 - share : 0}% <strong>{money(summary.variable)}</strong></span>
      </div>
      <p className="dash-meta dash-note">Fixed costs are estimated from similarly priced monthly transactions.</p>
    </Card>
  </section>;
}

function BankCard({ account, balance, count, statement, to, bookAt, onNavigate, onSaveStatement }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const saved = statement?.balance != null && statement.balance !== '' && (!statement.date || statement.date <= to) ? statement : null;
  const asAt = saved?.date || to;
  const statementBalance = saved ? Number(saved.balance) : balance;
  const bookBalance = bookAt(asAt);
  const difference = statementBalance - bookBalance;
  const number = String(statement?.number || account.account_number || '').replace(/\s/g, '');
  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (fields.balance !== '' && !Number.isFinite(Number(fields.balance))) return setError('Enter the balance as a number.');
    try {
      await onSaveStatement({ number: fields.number.trim(), balance: fields.balance === '' ? null : Number(fields.balance), date: fields.date || null });
      setEditing(false);
    } catch (failure) { setError(failure.message); }
  }
  return <Card title={<span className="dash-account-name">
      <i aria-hidden="true" className="dash-bank-dot" style={{ background: account.colour || undefined }} />{account.name}</span>}
    action={number ? <span className="dash-meta">··{number.slice(-4)}</span> : null}>
    {editing ? <form className="dash-statement-form" onSubmit={submit} onChange={() => setError('')}>
      <label>Account number<input name="number" defaultValue={statement?.number || ''} inputMode="numeric" autoComplete="off" /></label>
      <label>Statement balance<input name="balance" type="number" step="0.01" defaultValue={statement?.balance ?? ''} placeholder={balance.toFixed(2)} /></label>
      <label>As at<input name="date" type="date" defaultValue={statement?.date || to} /></label>
      {error && <p className="dash-attn" role="alert">{error}</p>}
      <div className="dash-account-actions">
        <button className="btn btn-sm btn-a" type="submit">Save</button>
        <button className="btn btn-sm" type="button" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </form> : <>
      <dl className="dash-balances">
        <div><dt>Statement balance</dt><dd className={tone(statementBalance)}>{money(statementBalance)}</dd></div>
        <div><dt>Book balance</dt><dd className={tone(bookBalance)}>{money(bookBalance)}</dd></div>
      </dl>
      <p className="dash-meta dash-statement-source">{saved
        ? `Statement as at ${formatDate(asAt)}`
        : 'From imported bank activity'} · <button type="button" className="dash-link" onClick={() => setEditing(true)}>Edit</button></p>
      <div className="dash-account-difference"><span>Statement less books</span>
        <strong className={Math.abs(difference) >= .005 ? 'dash-attn' : ''}>{money(difference)}</strong>
      </div>
      <div className="dash-account-actions">
        {count > 0 ? <button className="btn btn-sm btn-a" onClick={() => onNavigate('transactions', {
          accountId: account.id, allocation: 'uncategorised', to,
        })}>Reconcile {count} {count === 1 ? 'item' : 'items'}</button> : <span className="dash-meta pos">Up to date</span>}
        <button className="btn btn-sm" onClick={() => onNavigate('transactions', {
          accountId: account.id, allocation: 'categorised', to,
        })}>Review reconciled</button>
      </div>
    </>}
  </Card>;
}

function Obligations({ kind, items, today, ledgerTotal, onAdd, onSettle, onViewTransaction }) {
  const receivable = kind === 'receivable';
  const outstanding = items.filter(item => !item.paidOn).sort((a, b) =>
    (a.due || a.issued || '').localeCompare(b.due || b.issued || ''));
  const settled = items.filter(item => item.paidOn).sort((a, b) => b.paidOn.localeCompare(a.paidOn));
  const total = outstanding.reduce((sum, item) => sum + Number(item.amount), 0);
  return <Card title={receivable ? 'Owed to you' : 'Bills to pay'} className="dash-ops"
    action={<LinkButton onClick={onAdd}>{receivable ? 'New invoice' : 'Record a bill'}</LinkButton>}>
    {outstanding.length ? <>
      <p className="dash-value">{money(total)}</p>
      <p className="dash-meta">{outstanding.length} outstanding</p>
    </> : <p className="dash-meta">{receivable ? 'Nothing owed to you.' : 'All paid up.'}</p>}
    {outstanding.length > 0 && <div className="dash-due-list">
      {outstanding.map(item => {
        const overdue = item.due && item.due < today;
        const due = item.due ? `${receivable ? 'Expected' : 'Due'} ${dayLabel(item.due)}` : 'No due date';
        return <div className="dash-obligation" key={item.id}>
          <div><strong>{item.contact}</strong>
            <span className={`dash-meta ${overdue ? 'dash-attn' : ''}`}>
              {[overdue && 'Overdue', due, item.reference, item.description].filter(Boolean).join(' · ')}
            </span></div>
          <span className="dash-obligation-end"><b>{money(Number(item.amount))}</b>
            <button type="button" className="dash-link" onClick={() => onSettle(item)}>
              {receivable ? 'Mark received' : 'Mark paid'}</button></span>
        </div>;
      })}
    </div>}
    {settled.length > 0 && <details className="dash-due-list">
      <summary>{receivable ? 'Received' : 'Paid'} ({settled.length})</summary>
      {settled.map(item => <div className="dash-obligation" key={item.id}>
        <div><strong>{item.contact}</strong><span className="dash-meta">{formatDate(item.paidOn)}</span></div>
        <span className="dash-obligation-end"><b>{money(Number(item.amount))}</b>
          {item.transactionId && <LinkButton onClick={() => onViewTransaction(item.transactionId)}>View transaction</LinkButton>}
          <LinkButton onClick={() => onSettle(item)}>Update settlement</LinkButton>
        </span>
      </div>)}
    </details>}
    {Math.abs(ledgerTotal) >= .005 && <p className="dash-meta dash-note">{receivable ? 'Receivable' : 'Payable'} accounts in the ledger: {money(ledgerTotal)}</p>}
  </Card>;
}

export function Dashboard({ onNavigate }) {
  const { txns, accounts, catMap, budgets, journals } = useApp();
  const [period, setPeriod] = useState({ months: 1 });
  const [expanded, setExpanded] = useState(null);
  const today = todayISO();
  const { months } = period;
  const range = months ? getMonths(today, months) : period;
  const { from, to } = range;
  const days = daysInRange(from, to);
  const previousEnd = shiftDays(from, -1);
  const recap = previousMonth(to);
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
  const previous = activitySummary(filterByDateRange(activity, recap.from, recap.to), recurring);
  const periods = buildInsights(selected, weekly, recurring, from, to);
  const balances = accountBalances(accounts, posted, to);
  const accountMap = useMemo(() => Object.fromEntries(accounts.map(account => [account.id, account])), [accounts]);
  const reportJournals = useMemo(() => includeUnpostedAllocations(journals, posted, catMap, accountMap),
    [journals, posted, catMap, accountMap]);
  const ledger = buildBSFromJournals(reportJournals, '2000-01-01', to, catMap, accountMap);
  const receivables = ledger.assetLines.filter(line => catMap[line.id] && line.net > 0 &&
    (String(line.code) === '140' || /receivable|trade debtors/i.test(line.l)));
  const payables = ledger.liabilityLines.filter(line => catMap[line.id] && line.net > 0 &&
    (String(line.code) === '410' || /payable|trade creditors/i.test(line.l)));
  const unallocated = balances.reduce((total, row) => total + row.unallocated, 0);
  const worth = sumBalances(balances) + journalNetAssets(ledger, catMap, accountMap);
  const hasWorth = balances.length > 0 || [...ledger.assetLines, ...ledger.liabilityLines].some(line => catMap[line.id]);
  const worthAt = date => sumBalances(accountBalances(accounts, posted, date)) +
    journalNetAssets(buildBSFromJournals(reportJournals, '2000-01-01', date, catMap, accountMap), catMap, accountMap);
  const openingWorth = worthAt(previousEnd);
  const cashAccounts = balances.filter(({ account }) => liquid(account));
  const cash = sumBalances(cashAccounts);
  const duration = budgetMonths(from, to);
  const runway = cashAccounts.length > 0 && summary.expenses > 0 ? Math.max(0, cash) / (summary.expenses / duration) : null;

  const forecastStart = getMonths(to, 4).from;
  const forecastEnd = shiftDays(getMonths(to, 1).from, -1);
  const forecastRows = filterByDateRange(activity, forecastStart, forecastEnd);
  const baseline = activitySummary(forecastRows, recurring);
  const forecastSeries = projectionSeries(forecastRows, catMap);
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
    .map(([id, value], index) => ({
      id, colour: `series-${index % 6}`, name: catMap[id].l, spent: spending.get(id) || 0,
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
  const [plan, savePlan] = useOrgSetting('surplusPlan', DEFAULT_PLAN);
  const [statements, saveStatements] = useOrgSetting('bankStatements', {});
  const [receivableItems, saveReceivables] = useObligations('receivables');
  const [payableItems, savePayables] = useObligations('payables');
  const [settlement, setSettlement] = useState(null);
  const [transactionId, setTransactionId] = useState(null);
  const [adding, setAdding] = useState(null);
  const surplus = forecast === null ? null : forecast * HORIZON;
  const allocation = allocate(Array.isArray(plan) && plan.length ? plan : DEFAULT_PLAN, surplus ?? 0);
  const setRange = value => { setPeriod(value); setExpanded(null); };
  const open = name => setExpanded(current => current === name ? null : name);
  const openProps = name => ({
    type: 'button', className: 'card dash-tile', 'aria-expanded': expanded === name,
    'aria-controls': 'dash-' + name, onClick: () => open(name),
  });
  const nextMonthStart = nextMonth(from);
  const scheduled = currentMonth ? [...new Map(filterByDateRange(activity, getMonths(to, 3).from, to)
    .filter(row => row.amt < 0 && recurring.has(merchant(row)))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(row => [merchant(row), row])).values()]
    .map(row => ({ ...row, estimated: nextMonth(from, Number(row.date.slice(-2))) }))
    .sort((a, b) => a.estimated.localeCompare(b.estimated)) : [];
  const worthDates = expanded === 'worth'
    ? Array.from({ length: Math.min(days, 92) }, (_, index) =>
      shiftDays(from, Math.round(index * (days - 1) / Math.max(1, Math.min(days, 92) - 1))))
    : [];

  return <main className="dash">
    <h1>{title}</h1>
    <PeriodControls from={from} to={to} months={months} today={today} onChange={setRange} />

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
      <Card title={`${formatMonth(nextMonthStart).split(' ')[0]} scheduled payments`}
        action={<span className="dash-meta">Estimated</span>} className="dash-schedule">
        {scheduled.length ? <>
          {scheduled.slice(0, 3).map(row => <div className="dash-bill" key={row.id}>
            <time dateTime={row.estimated}><strong>{Number(row.estimated.slice(-2))}</strong>{compactMonth(row.estimated)}</time>
            <span>{row.payee || row.desc || 'Expense'}
              <small>{accountMap[row.account_id]?.name || 'Monthly recurring expense'}</small></span>
            <strong>{money(-row.amt)}</strong>
          </div>)}
          <div className="dash-schedule-total"><span>Estimated total{scheduled.length > 3 ? ` · ${scheduled.length} payments` : ''}</span>
            <strong>{money(scheduled.reduce((total, row) => total - row.amt, 0))}</strong></div>
          {scheduled.length > 3 && <details className="dash-details dash-schedule-all"><summary>View all estimated payments</summary>
            <FigureTable label="Estimated payments" columns={['Date', 'Payee', 'Estimate']}
              rows={scheduled.map(row => [row.id, dayLabel(row.estimated), row.payee || row.desc || 'Expense', money(-row.amt)])} />
          </details>}
        </> : <p className="dash-meta">No upcoming payments estimated from recurring activity.</p>}
      </Card>
    </section>}

    <section className="dash-outlook" aria-label="Financial health">
      <button {...openProps('worth')}>
        <span className="dash-tile-title">Net worth</span>
        <span className={`dash-value ${tone(worth) || ''}`}>{hasWorth ? money(worth) : '—'}</span>
        <span className="dash-meta">As at {formatDate(to)}</span>
        {hasWorth && <>
          <strong className={worthChange > 0 ? 'pos' : tone(worthChange)}>
            {money(worthChange, true)}
            {worthChangePercent !== null && ` (${worthChangePercent > 0 ? '+' : worthChangePercent < 0 ? '−' : ''}${Math.abs(worthChangePercent).toFixed(1)}%)`}
          </strong>
          <span className="dash-meta">Opening balance at {formatDate(previousEnd)} · {money(openingWorth)}</span>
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
        {surplus === null ? <span className="dash-value">—</span> : surplus > 0
          ? <AllocationRing pieces={allocation} surplus={surplus} />
          : <span className={`dash-value ${tone(surplus) || ''}`}>{money(surplus, true)}</span>}
        <span className="dash-meta">{surplus === null ? 'No activity in the last three completed months'
          : surplus > 0 ? `Projected surplus over the next ${HORIZON} months` : `Projected shortfall over the next ${HORIZON} months`}</span>
      </button>
      <div id="dash-worth" className="dash-panel" hidden={expanded !== 'worth'}>
        {expanded === 'worth' && <Card title="Net worth over the selected period"
          action={<LinkButton onClick={() => onNavigate('balance')}>Balance sheet</LinkButton>}>
          {hasWorth ? <WorthTrend points={worthDates.map(day => [formatDate(day), worthAt(day)])} />
            : <p className="dash-meta">No asset or liability balances at the end of this period.</p>}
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
          <MovementChart periods={periods} weekly={weekly} />
          <FigureTable label="Inflows and outflows" columns={['Period', 'Inflows', 'Outflows', 'Net outflows']}
            rows={periods.map(p => [p.start, weekly ? formatDate(p.start) : formatMonth(p.start),
              money(p.income), money(p.expenses), money(-p.net)])} />
          </> : <p className="dash-meta">No activity for this period.</p>}
        </Card>}
      </div>
      <div id="dash-projection" className="dash-panel" hidden={expanded !== 'projection'}>
        {expanded === 'projection' && <Card title="Cashflow projection" action={<span className="dash-meta">Next 6 months</span>}>
          <div className="dash-projection-panel">
            <div>
              {forecast !== null && <ForecastChart asAt={to} baseline={baseline} series={forecastSeries} />}
              <p className="dash-meta dash-note">Projection uses average recorded cash activity in the three completed months before {formatMonth(to)}.</p>
            </div>
            <SurplusPlan plan={allocation} surplus={surplus ?? 0} accounts={accounts} onSave={savePlan} />
          </div>
        </Card>}
      </div>
    </section>

    <Spending periods={periods} summary={summary} weekly={weekly} from={from} to={to} recurring={recurring} />

    <section aria-labelledby="dash-accounts">
      <div className="dash-card-header">
        <h2 id="dash-accounts">Bank accounts</h2><LinkButton onClick={() => onNavigate('accounts')}>Manage accounts</LinkButton>
      </div>
      <p className="dash-meta dash-note">{formatDate(to)} · {unallocated} {unallocated === 1 ? 'item' : 'items'} to reconcile</p>
      <div className="dash-accounts">
        {balances.length === 0 && <p className="dash-meta">No bank accounts at the end of this period.</p>}
        {balances.map(({ account, balance, unallocated: count }) => <BankCard key={account.id}
          account={account} balance={balance} count={count} to={to} onNavigate={onNavigate}
          statement={statements?.[account.id]}
          bookAt={date => accountBalances([account], posted, date)[0]?.bookBalance ?? 0}
          onSaveStatement={value => saveStatements(current => ({ ...(current || {}), [account.id]: value }))} />)}
      </div>
    </section>
    <section className="dash-two" aria-label="Receivables and bills">
      <Obligations kind="receivable" items={receivableItems} today={today}
        ledgerTotal={receivables.reduce((total, line) => total + line.net, 0)}
        onAdd={() => setAdding('receivable')} onSettle={item => setSettlement({ kind: 'receivable', item })} onViewTransaction={setTransactionId} />
      <Obligations kind="payable" items={payableItems} today={today}
        ledgerTotal={payables.reduce((total, line) => total + line.net, 0)}
        onAdd={() => setAdding('payable')} onSettle={item => setSettlement({ kind: 'payable', item })} onViewTransaction={setTransactionId} />
    </section>
    {adding && <ObligationModal kind={adding} onClose={() => setAdding(null)} />}
    {settlement && <SettlementModal {...settlement} today={today} transactions={posted} accounts={accountMap}
      obligations={[...receivableItems, ...payableItems]}
      save={settlement.kind === 'receivable' ? saveReceivables : savePayables}
      onClose={() => setSettlement(null)} />}
    {transactionId && <TransactionModal txnId={transactionId} onClose={() => setTransactionId(null)} />}


    <section className="dash-two" aria-label="Budgets and prior period">
      <Card title={currentMonth ? formatMonth(from).split(' ')[0] + ' budgets' : 'Budgets'}
        action={<LinkButton onClick={() => onNavigate('budgets')}>Edit</LinkButton>}>
        {targets.length === 0 && <p className="dash-meta">No budgets set.</p>}
        {targets.map(target => <div className="dash-cost-row" key={target.id}>
          <span>{target.name}</span>
          <Track max={target.limit} values={[[target.spent, target.spent > target.limit ? 'over' : target.colour]]}
            label={`${money(target.spent)} of ${money(target.limit)}`} />
          <b className={tone(target.limit - target.spent)}>{money(target.spent)} of {money(target.limit)}</b>
        </div>)}
      </Card>
      <Card title="Prior month" className="dash-recap"
        action={<LinkButton onClick={() => onNavigate('pl')}>Profit &amp; loss</LinkButton>}>
        <FinanceFacts summary={previous} />
        <p className="dash-meta dash-note">{rangeLabel(recap.from, recap.to)}</p>
      </Card>
    </section>
  </main>;
}
