/**
 * views/Reports/ReportTable.jsx
 * The reports' date bar (date range, compare with, more, update) and the statement table:
 * section headings, account rows whose figures open the transactions behind them, totals.
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { compareOptions, normaliseCompare, presetRanges, presetLabel, figure, statementAmount } from './reportPeriods';

const FigureFormat = createContext(figure);

function useDismiss(open, close) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = event => { if (!ref.current?.contains(event.target)) close(); };
    const onKey = event => { if (event.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, close]);
  return ref;
}

/**
 * Date range (with presets), Compare with, More (report options) and Update. Nothing changes
 * until Update. Remount it (key) when the applied values change so the draft starts from them.
 */
export function ReportControls({ compare, onCompare, more = [], balance, onExport }) {
  const { dateFrom, dateTo, setReportPeriod } = useApp();
  const [unit, setUnit] = useState(balance?.unit);
  const [count, setCount] = useState(balance?.count);
  const [from, setFrom] = useState(dateFrom);
  const [to, setTo] = useState(dateTo);
  const [cmp, setCmp] = useState(normaliseCompare(compare, dateFrom, dateTo));
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const presetsRef = useDismiss(presetsOpen, () => setPresetsOpen(false));
  const moreRef = useDismiss(moreOpen, () => setMoreOpen(false));
  const dirty = (balance && (unit !== balance.unit || count !== balance.count)) || from !== dateFrom || to !== dateTo || normaliseCompare(cmp, from, to) !== normaliseCompare(compare, dateFrom, dateTo);
  const valid = to && (balance || (from && from <= to));

  function update(nextCompare = cmp) {
    if (!valid) return;
    if (balance) {
      balance.onChange({ unit, count });
      if (to !== dateTo) setReportPeriod({ dateFrom: from <= to ? from : to, dateTo: to, fyMode: 'custom' });
      return;
    }
    const fy = /^(\d{4})-07-01$/.exec(from);
    const fyMode = fy && to === `${Number(fy[1]) + 1}-06-30` ? Number(fy[1]) : 'custom';
    if (from !== dateFrom || to !== dateTo) setReportPeriod({ dateFrom: from, dateTo: to, fyMode });
    onCompare(normaliseCompare(nextCompare, from, to));
  }
  // Picking a comparison applies straight away (with any dates typed but not yet applied).
  function chooseCompare(value) {
    setCmp(value);
    if (valid) update(value);
  }

  return (
    <form className={`xr-bar${balance ? ' xr-snapshot' : ''}`} onSubmit={event => { event.preventDefault(); update(); }}>
      {balance ? <>
        <label className="xr-field"><span className="xr-lbl">As at</span>
          <input className="xr-date" type="date" required value={to} onChange={event => setTo(event.target.value)} />
        </label>
        <label className="xr-field"><span className="xr-lbl">Compare with</span>
          <select value={unit} onChange={event => setUnit(event.target.value)}>
            <option value="financial-year">Financial year ends</option>
            <option value="quarter">Quarter ends</option>
            <option value="month">Month ends</option>
          </select>
        </label>
        <label className="xr-field"><span className="xr-lbl">Prior periods</span>
          <select value={count} onChange={event => setCount(Number(event.target.value))}>
            {[0, 1, 2, 3, 4].map(value => <option key={value} value={value}>{value || 'None'}</option>)}
          </select>
        </label>
      </> : <>
      <div className="xr-field">
        <span className="xr-lbl"><b>Date range:</b> {presetLabel(from, to)}</span>
        <div className="xr-range" ref={presetsRef}>
          <input type="date" aria-label="From" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} />
          <input type="date" aria-label="To" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} />
          <button type="button" className="xr-caret" aria-label="Choose a date range" aria-haspopup="menu" aria-expanded={presetsOpen}
            onClick={() => setPresetsOpen(value => !value)}>▾</button>
          {presetsOpen && (
            <div className="xr-menu" role="menu">
              {presetRanges().map(preset => (
                <button key={preset.id} type="button" role="menuitem"
                  className={preset.from === from && preset.to === to ? 'on' : ''}
                  onClick={() => { setFrom(preset.from); setTo(preset.to); setPresetsOpen(false); }}>
                  {preset.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <label className="xr-field">
        <span className="xr-lbl"><b>Compare with</b></span>
        <select value={normaliseCompare(cmp, from, to)} onChange={event => chooseCompare(event.target.value)}>
          {compareOptions(from, to).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      </>}
      <span className="xr-gap" />
      {(more.length > 0 || onExport) && (
        <div className="xr-more" ref={moreRef}>
          <button type="button" className="xr-btn" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen(value => !value)}>⋮ More</button>
          {moreOpen && (
            <div className="xr-menu xr-menu-right" role="menu">
              {more.map(option => (
                <label key={option.id} className="xr-check" role="menuitemcheckbox" aria-checked={option.checked}>
                  <input type="checkbox" checked={option.checked} onChange={event => option.onChange(event.target.checked)} />
                  {option.label}
                </label>
              ))}
              {onExport && <button type="button" role="menuitem" onClick={() => { onExport(); setMoreOpen(false); }}>Export CSV</button>}
            </div>
          )}
        </div>
      )}
      <button type="submit" className={`xr-btn xr-btn-primary${dirty ? ' dirty' : ''}`} disabled={!valid}>Update</button>
    </form>
  );
}

/** A figure that opens the transactions behind it. Zero is a dash, not a link. */
export function Amount({ value, onOpen, title }) {
  const format = useContext(FigureFormat);
  if (!onOpen || value == null || Math.abs(value) < 0.005) return <span className="xr-num">{format(value)}</span>;
  return <button type="button" className="xr-num xr-link" aria-label={title} title={title} onClick={onOpen}>{format(value)}</button>;
}

/** The statement: a header row of column labels, then rows. */
/** `fit`: squeeze comparison columns into the standard page (P&L, Balance Sheet); off for a wide page. */
/** `subColumn`: with one period, accounts inside a group put their figures in an inner column, leaving
 *  the right-hand column for totals. */
export function Statement({ columns, labelHeader = '', fit = true, subColumn = false, studio = false, children }) {
  const size = fit && columns.length > 2 ? ` xr-n${Math.min(columns.length, 4)}` : '';
  const sub = subColumn && columns.length === 1 ? ' xr-sub' : '';
  return (
    <div className={`xr${size}${sub}`} role="table" tabIndex={studio ? 0 : undefined} aria-label={studio ? "Statement figures" : undefined} style={{ '--xr-cols': columns.length }}>
      <div className="xr-row xr-head" role="row">
        <span role="columnheader">{labelHeader}</span>
        {columns.map((column, index) => <span key={index} role="columnheader" title={column.title}>{column.label}</span>)}
      </div>
      <FigureFormat.Provider value={studio ? statementAmount : figure}>{children}</FigureFormat.Provider>
    </div>
  );
}

export function Section({ title, level = 1 }) {
  return <div className={`xr-row xr-sec xr-sec-${level}`} role="row"><span role="rowheader">{title}</span></div>;
}

/** An account row: its name, then one figure per column. */
export function Line({ label, values, open, indent = 1, sub = false }) {
  const format = useContext(FigureFormat);
  return (
    <div className={`xr-row xr-line xr-in-${indent}${sub ? ' xr-subline' : ''}`} role="row">
      <span role="rowheader">{label}</span>
      {values.map((value, index) => (
        <span key={index} role="cell" data-amount={value}><Amount value={value} title={`${label}, ${format(value)}`} onOpen={open ? () => open(index) : null} /></span>
      ))}
    </div>
  );
}

/** A total: bold, ruled above. `grand` for Net Profit / Net Assets. */
export function Total({ label, values, indent = 1, grand = false }) {
  const format = useContext(FigureFormat);
  return (
    <div className={`xr-row xr-total xr-in-${indent}${grand ? ' xr-grand' : ''}`} role="row">
      <span role="rowheader">{label}</span>
      {values.map((value, index) => <span key={index} role="cell" data-amount={value} className="xr-num">{format(value)}</span>)}
    </div>
  );
}

/**
 * A section's headings from the report layout: each with its accounts and a total, or, for a
 * heading holding one account of the same name, a plain line. `open(row)` returns the column
 * handler for that row's figures.
 */
export function Blocks({ blocks, open, indent = 1, memberIndent = indent + 1 }) {
  return blocks.map(({ group, rows, plain }) => (plain
    ? <Line key={group.id} label={rows[0].label} values={rows[0].values} open={open?.(rows[0])} indent={indent} />
    : (
      <div key={group.id} role="rowgroup">
        <Section title={group.title} level={2} />
        {rows.map(row => <Line key={row.key} label={row.label} values={row.values} open={open?.(row)} indent={memberIndent} sub />)}
        <Total label={`Total ${group.title}`} values={rows[0].values.map((_, i) => rows.reduce((sum, row) => sum + row.values[i], 0))} indent={indent} />
      </div>
    )));
}
