/**
 * views/Reports/ProfitAndLoss.jsx
 * Profit & Loss, laid out like a Xero statement: Trading Income, Cost of Sales, Gross Profit,
 * Other Income, Operating Expenses, Net Profit. One column per period (the range, then any
 * comparisons). Every figure opens the transactions behind it.
 */
import { useMemo, useState } from 'react';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useApp } from '../../context/AppContext';
import { MetricCard } from '../../components/ui/index';
import { fmtReport, filterByDateRange, buildPLFromJournals } from '../../utils/helpers';
import { A4Paper } from './reportComponents';
import { DrillPanel } from './DrillPanel';
import { ReportControls, Statement, Section, Line, Total } from './ReportTable';
import { buildPeriods, plSection, accountName, rangeText } from './reportPeriods';
import { includeUnpostedAllocations } from './reportHelpers';

const SECTIONS = [
  ['trading-income', 'Trading Income'],
  ['cost-of-sales', 'Cost of Sales'],
  ['other-income', 'Other Income'],
  ['operating-expenses', 'Operating Expenses'],
];

/** { catId: amount } for one period: income as credits less debits, expenses the other way. */
function periodAmounts({ hasJournals, journals, txns, catMap, accountMap, from, to }) {
  const out = {};
  if (hasJournals) {
    const pl = buildPLFromJournals(journals, from, to, catMap, accountMap);
    for (const line of pl.allLines) out[line.id] = line.t === 'income' ? line.cr - line.dr : line.dr - line.cr;
    return out;
  }
  for (const t of filterByDateRange(txns, from, to)) {
    const cat = catMap[t.cat];
    if (!cat || (cat.t !== 'income' && cat.t !== 'expense')) continue;
    out[cat.id] = (out[cat.id] || 0) + (cat.t === 'income' ? t.amt : -t.amt);
  }
  return out;
}

export function ProfitAndLoss() {
  const { txns, catMap, dateFrom, dateTo, journals, accounts } = useApp();
  const [drill, setDrill] = useState(null);
  const [compare, setCompare] = useLocalStorage('ledger.ProfitAndLoss.compare', 'none');
  const [codes, setCodes] = useLocalStorage('ledger.ProfitAndLoss.codes', false);
  const accountMap = useMemo(() => Object.fromEntries((accounts || []).map(a => [a.id, a])), [accounts]);
  const reportJournals = useMemo(() => includeUnpostedAllocations(journals, txns, catMap, accountMap), [journals, txns, catMap, accountMap]);
  const hasJournals = reportJournals.some(j => (j.journal_lines || j.lines || []).some(l => l.category_id));
  const periods = useMemo(() => buildPeriods(dateFrom, dateTo, compare), [dateFrom, dateTo, compare]);

  const { sections, totals } = useMemo(() => {
    const amounts = periods.map(p => periodAmounts({ hasJournals, journals: reportJournals, txns, catMap, accountMap, from: p.from, to: p.to }));
    const ids = [...new Set(amounts.flatMap(a => Object.keys(a)))]
      .filter(id => catMap[id] && amounts.some(a => Math.abs(a[id] || 0) > 0.005));
    const bySection = Object.fromEntries(SECTIONS.map(([key]) => [key, []]));
    for (const id of ids) {
      const cat = catMap[id];
      const name = accountName(cat, catMap);
      bySection[plSection(cat)].push({ cat, label: codes && cat.code ? `${cat.code}  ${name}` : name, sortKey: name.toLowerCase(), values: amounts.map(a => a[id] || 0) });
    }
    for (const rows of Object.values(bySection)) rows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    const sum = key => periods.map((_, i) => bySection[key].reduce((s, row) => s + row.values[i], 0));
    const t = Object.fromEntries(SECTIONS.map(([key]) => [key, sum(key)]));
    const gross = periods.map((_, i) => t['trading-income'][i] - t['cost-of-sales'][i]);
    const net = periods.map((_, i) => gross[i] + t['other-income'][i] - t['operating-expenses'][i]);
    return { sections: bySection, totals: { ...t, gross, net } };
  }, [periods, hasJournals, reportJournals, txns, catMap, accountMap, codes]);

  const income = totals['trading-income'][0] + totals['other-income'][0];
  const expenses = totals['cost-of-sales'][0] + totals['operating-expenses'][0];
  const net = totals.net[0];
  const open = cat => index => setDrill({ cat, from: periods[index].from, to: periods[index].to });
  const columns = periods.map(p => ({ label: p.label, title: rangeText(p.from, p.to) }));
  const empty = Object.values(sections).every(rows => !rows.length);

  function block(key, title) {
    const rows = sections[key];
    if (!rows.length) return null;
    return (
      <>
        <Section title={title} />
        {rows.map(row => <Line key={row.cat.id} label={row.label} values={row.values} open={open(row.cat)} />)}
        <Total label={`Total ${title}`} values={totals[key]} />
      </>
    );
  }

  return (
    <div>
      <ReportControls key={`${dateFrom}|${dateTo}|${compare}`} compare={compare} onCompare={setCompare}
        more={[{ id: 'codes', label: 'Show account codes', checked: codes, onChange: setCodes }]} />
      <div className="metrics">
        <MetricCard label="Total income" value={fmtReport(income)} valueClass={income >= 0 ? 'vp' : 'vn'} />
        <MetricCard label="Total expenses" value={fmtReport(expenses)} valueClass={expenses >= 0 ? 'vn' : 'vp'} />
        <MetricCard label="Net profit / (loss)" value={fmtReport(net)} valueClass={net >= 0 ? 'vp' : 'vn'} />
        <MetricCard label="Expense ratio" value={`${income > 0 ? Math.round((Math.abs(expenses) / income) * 100) : 0}%`} valueClass="va" />
      </div>
      <A4Paper title="Profit and Loss" wide={periods.length > 2} subtitle={`For the period ${rangeText(dateFrom, dateTo)}`}>
        <Statement columns={columns}>
          {empty && <div className="xr-note">No income or expenses in this period.</div>}
          {block('trading-income', 'Trading Income')}
          {sections['cost-of-sales'].length > 0 && block('cost-of-sales', 'Cost of Sales')}
          {(sections['trading-income'].length > 0 || sections['cost-of-sales'].length > 0) && <Total label="Gross Profit" values={totals.gross} indent={0} />}
          {block('other-income', 'Other Income')}
          {block('operating-expenses', 'Operating Expenses')}
          {!empty && <Total label="Net Profit" values={totals.net} indent={0} grand />}
        </Statement>
      </A4Paper>
      {drill && <DrillPanel cat={drill.cat} txns={txns} dateFrom={drill.from} dateTo={drill.to} onClose={() => setDrill(null)} />}
    </div>
  );
}
