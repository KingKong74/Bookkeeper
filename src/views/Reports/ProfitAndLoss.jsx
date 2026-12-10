/**
 * views/Reports/ProfitAndLoss.jsx
 * Profit and Loss: Income and Expenses under the headings of the report layout (editable on the
 * report, saved to the organisation), each heading with its accounts and a total, then Net
 * Profit. One column per period (the range, then any comparisons). Every figure opens the
 * transactions behind it.
 */
import { useMemo, useState } from 'react';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useApp } from '../../context/AppContext';
import { MetricCard } from '../../components/ui/index';
import { filterByDateRange, buildPLFromJournals } from '../../utils/helpers';
import { ReportWorkspace } from './ReportWorkspace';
import { DrillPanel } from './DrillPanel';
import { Statement, Section, Total, Blocks } from './ReportTable';
import { useReportLayout } from '../../hooks/useReportLayout';
import { buildPeriods, rangeText, statementAmount } from './reportPeriods';
import { PL_SECTIONS, isIncomeTax, plItems, resolveLayout, sectionBlocks } from './reportLayout';
import { includeUnpostedAllocations } from './reportHelpers';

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
  const { txns, cats, catMap, dateFrom, dateTo, journals, accounts } = useApp();
  const [drill, setDrill] = useState(null);
  const [compare, setCompare] = useLocalStorage('ledger.ProfitAndLoss.compare', 'none');
  const [codes, setCodes] = useLocalStorage('ledger.ProfitAndLoss.codes', false);
  const layout = useReportLayout('pl');
  const accountMap = useMemo(() => Object.fromEntries((accounts || []).map(a => [a.id, a])), [accounts]);
  const reportJournals = useMemo(() => includeUnpostedAllocations(journals, txns, catMap, accountMap), [journals, txns, catMap, accountMap]);
  const hasJournals = reportJournals.some(j => (j.journal_lines || j.lines || []).some(l => l.category_id));
  const periods = useMemo(() => buildPeriods(dateFrom, dateTo, compare), [dateFrom, dateTo, compare]);
  const items = useMemo(() => plItems(cats || []), [cats]);
  const groups = useMemo(() => resolveLayout(layout.saved, items, PL_SECTIONS), [layout.saved, items]);

  const { rowsByKey, totals } = useMemo(() => {
    const amounts = periods.map(p => periodAmounts({ hasJournals, journals: reportJournals, txns, catMap, accountMap, from: p.from, to: p.to }));
    const map = new Map();
    const sum = { income: periods.map(() => 0), expense: periods.map(() => 0), tax: periods.map(() => 0) };
    for (const id of new Set(amounts.flatMap(a => Object.keys(a)))) {
      const cat = catMap[id];
      const values = amounts.map(a => a[id] || 0);
      if (!cat || values.every(v => Math.abs(v) < 0.005)) continue;
      map.set(id, { key: id, cat, name: cat.l, label: codes && cat.code ? `${cat.code}  ${cat.l}` : cat.l, values });
      const section = isIncomeTax(cat) ? 'tax' : cat.t;
      values.forEach((v, i) => { sum[section][i] += v; });
    }
    const beforeTax = periods.map((_, i) => sum.income[i] - sum.expense[i]);
    return { rowsByKey: map, totals: { ...sum, beforeTax, net: beforeTax.map((v, i) => v - sum.tax[i]) } };
  }, [periods, hasJournals, reportJournals, txns, catMap, accountMap, codes]);

  const income = totals.income[0];
  const expenses = totals.expense[0];
  const net = totals.net[0];
  const open = row => index => setDrill({ cat: row.cat, from: periods[index].from, to: periods[index].to });
  const columns = periods.map(p => ({ label: p.label, title: rangeText(p.from, p.to) }));
  const hasTax = [...rowsByKey.values()].some(row => isIncomeTax(row.cat));
  const names = useMemo(() => new Map(items.filter(item => item.active || rowsByKey.has(item.key)).map(item => [item.key, item.name])), [items, rowsByKey]);

  return (
    <>
      <ReportWorkspace title="Profit and loss" subtitle={`For the period ${rangeText(dateFrom, dateTo)}`}
        layout={layout} groups={groups} defaultGroups={() => resolveLayout(null, items, PL_SECTIONS)} names={names} amounts={new Map([...rowsByKey].map(([key, row]) => [key, row.values[0]]))} sections={PL_SECTIONS} accountCodes={new Map((cats || []).map(cat => [cat.id, cat.code]))}
        controlsKey={`${dateFrom}|${dateTo}|${compare}`}
        controls={{ compare, onCompare: setCompare, more: [
          { id: 'codes', label: 'Show account codes', checked: codes, onChange: setCodes },
        ] }}
        metrics={<section className="metrics report-kpis" aria-label="Profit and loss totals">
          <MetricCard label="Total income" value={statementAmount(income, true)} valueClass={income > 0 ? 'vp' : ''} />
          <MetricCard label="Total expenses" value={statementAmount(expenses, true)} />
          <MetricCard label={hasTax ? 'Net profit after tax' : 'Net profit / (loss)'} value={statementAmount(net, true)} valueClass={net < 0 ? 'vn' : ''} />
          <MetricCard label="Expense ratio" value={income > 0 ? `${Math.round(Math.abs(expenses) / income * 100)}%` : '—'} />
        </section>}>
        {(currentGroups, preview, order) => {
          const incomeBlocks = sectionBlocks(currentGroups, 'income', rowsByKey, order?.income);
          const expenseBlocks = sectionBlocks(currentGroups, 'expense', rowsByKey, order?.expense);
          const taxBlocks = sectionBlocks(currentGroups, 'tax', rowsByKey, order?.tax);
          const drillAccount = preview ? undefined : open;
          return <Statement studio columns={columns} labelHeader="Account">
            {!incomeBlocks.length && !expenseBlocks.length && !taxBlocks.length && <div className="xr-note">No income or expenses in this period.</div>}
            {incomeBlocks.length > 0 && (
              <>
                <Section title="Income" />
                <Blocks blocks={incomeBlocks} open={drillAccount} memberIndent={1} />
                <Total label="Total income" values={totals.income} indent={0} />
              </>
            )}
            {expenseBlocks.length > 0 && (
              <>
                <Section title="Expenses" />
                <Blocks blocks={expenseBlocks} open={drillAccount} memberIndent={1} />
                <Total label="Total expenses" values={totals.expense} indent={0} />
              </>
            )}
            {taxBlocks.length > 0 ? (
              <>
                <Total label="Net profit before tax" values={totals.beforeTax} indent={0} grand />
                <Section title="Income tax" />
                <Blocks blocks={taxBlocks} open={drillAccount} memberIndent={1} />
                <Total label="Total income tax" values={totals.tax} indent={0} />
                <Total label="Net profit after tax" values={totals.net} indent={0} grand />
              </>
            ) : (incomeBlocks.length > 0 || expenseBlocks.length > 0) && <Total label="Net profit" values={totals.net} indent={0} grand />}
          </Statement>;
        }}
      </ReportWorkspace>
      {drill && <DrillPanel studio cat={drill.cat} txns={txns} dateFrom={drill.from} dateTo={drill.to} onClose={() => setDrill(null)} />}
    </>
  );
}
