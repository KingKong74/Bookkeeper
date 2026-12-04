/**
 * views/Reports/BalanceSheet.jsx
 * Balance Sheet: Assets and Liabilities under the headings of the report layout (editable on
 * the report, saved to the organisation), Net Assets, then Equity with Current Year Earnings
 * and Retained Earnings. One column per "as at" date: the end of the range, then any
 * comparisons. Every account figure opens the transactions behind it.
 */
import { useMemo, useState } from 'react';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useApp } from '../../context/AppContext';
import { buildBSFromJournals, buildPLFromJournals, filterByDateRange } from '../../utils/helpers';
import { A4Paper } from './reportComponents';
import { DrillPanel } from './DrillPanel';
import { ReportControls, Statement, Section, Line, Total, Blocks } from './ReportTable';
import { LayoutEditor } from './LayoutEditor';
import { useReportLayout } from '../../hooks/useReportLayout';
import { buildPeriods, longDate, fyStartOf } from './reportPeriods';
import { BS_SECTIONS, bsItems, resolveLayout, sectionBlocks } from './reportLayout';
import { includeUnpostedAllocations } from './reportHelpers';

const BEGINNING = '2000-01-01';

export function BalanceSheet() {
  const { txns, cats, catMap, dateFrom, dateTo, journals, accounts } = useApp();
  const [drill, setDrill] = useState(null);
  const [editing, setEditing] = useState(false);
  const layout = useReportLayout('bs');
  const [compare, setCompare] = useLocalStorage('ledger.BalanceSheet.compare', 'none');
  const [showZero, setShowZero] = useLocalStorage('ledger.BalanceSheet.showZero', false);
  const [codes, setCodes] = useLocalStorage('ledger.BalanceSheet.codes', false);
  const accountMap = useMemo(() => Object.fromEntries((accounts || []).map(a => [a.id, a])), [accounts]);
  const reportJournals = useMemo(() => includeUnpostedAllocations(journals, txns, catMap, accountMap), [journals, txns, catMap, accountMap]);
  const hasJournals = reportJournals.some(j => (j.journal_lines || j.lines || []).some(l => l.category_id));
  const periods = useMemo(() => buildPeriods(dateFrom, dateTo, compare), [dateFrom, dateTo, compare]);
  const items = useMemo(() => bsItems(cats || [], accounts || []), [cats, accounts]);
  const sections = useMemo(() => new Map(items.map(item => [item.key, item.section])), [items]);
  const groups = useMemo(() => resolveLayout(layout.saved, items, BS_SECTIONS), [layout.saved, items]);

  const sheet = useMemo(() => {
    const columns = periods.map(({ to: asAt }) => {
      const values = {};
      const meta = {};
      // Bank accounts: opening balance plus every transaction to the date.
      for (const a of accounts || []) {
        const sum = (txns || []).filter(t => t.account_id === a.id && t.date <= asAt).reduce((s, t) => s + (t.amt ?? 0), 0);
        const ob = parseFloat(a.opening_balance) || 0;
        const owed = a.type === 'credit_card' || a.type === 'loan';
        const key = `bank:${a.id}`;
        values[key] = owed ? ob - sum : ob + sum;
        meta[key] = { bank: a, line: { bankType: a.type, l: a.name } };
      }
      // Chart accounts from the journals.
      const bs = buildBSFromJournals(reportJournals, BEGINNING, asAt, catMap, accountMap);
      for (const line of [...bs.assetLines, ...bs.liabilityLines, ...bs.equityLines]) {
        if (accountMap[line.id] || !catMap[line.id]) continue;
        const key = `cat:${line.id}`;
        values[key] = line.net;
        meta[key] = { cat: catMap[line.id], line: catMap[line.id] };
      }
      // This financial year's profit, to the date.
      const fyFrom = fyStartOf(asAt);
      let earnings;
      if (hasJournals) {
        earnings = buildPLFromJournals(reportJournals, fyFrom, asAt, catMap, accountMap).netProfit;
      } else {
        earnings = filterByDateRange(txns, fyFrom, asAt).reduce((s, t) => {
          const c = catMap[t.cat];
          return c && (c.t === 'income' || c.t === 'expense') ? s + t.amt : s;
        }, 0);
      }
      return { values, meta, earnings };
    });

    const keys = [...new Set(columns.flatMap(c => Object.keys(c.values)))];
    const rowsByKey = new Map();
    const totals = { asset: periods.map(() => 0), liability: periods.map(() => 0), equity: periods.map(() => 0) };
    for (const key of keys) {
      const meta = columns.find(c => c.meta[key])?.meta[key];
      const section = sections.get(key) ?? (meta.cat?.t || 'asset');
      const values = columns.map(c => c.values[key] || 0);
      values.forEach((v, i) => { totals[section][i] += v; });
      if (values.every(v => Math.abs(v) < 0.005) && !(showZero && meta.bank)) continue;
      const name = meta.bank ? meta.bank.name : meta.cat.l;
      const code = meta.cat?.code;
      rowsByKey.set(key, { key, meta, section, values, name, label: codes && code ? `${code}  ${name}` : name });
    }
    const netAssets = periods.map((_, i) => totals.asset[i] - totals.liability[i]);
    const earnings = columns.map(c => c.earnings);
    const retained = periods.map((_, i) => netAssets[i] - totals.equity[i] - earnings[i]);
    return { rowsByKey, totals, netAssets, earnings, retained };
  }, [periods, accounts, txns, reportJournals, catMap, accountMap, hasJournals, showZero, codes, sections]);

  const open = row => index => {
    const asAt = periods[index].to;
    const bank = row.meta.bank;
    const cat = bank
      ? { id: bank.id, l: bank.name, col: bank.colour || '#185FA5', ac: bank.type, t: row.section, _isBankDrill: true }
      : row.meta.cat;
    setDrill({ cat, from: BEGINNING, to: asAt });
  };
  const columns = periods.map(p => ({ label: longDate(p.to), title: `As at ${longDate(p.to)}` }));
  const blocks = section => sectionBlocks(groups, section, sheet.rowsByKey);
  const names = new Map(items.filter(item => item.active || sheet.rowsByKey.has(item.key)).map(item => [item.key, item.name]));

  return (
    <div>
      <ReportControls key={`${dateFrom}|${dateTo}|${compare}`} compare={compare} onCompare={setCompare}
        more={[
          { id: 'zero', label: 'Show zero-balance bank accounts', checked: showZero, onChange: setShowZero },
          { id: 'codes', label: 'Show account codes', checked: codes, onChange: setCodes },
        ]} />
      <div className="xr-tools">
        {!editing && <button type="button" className="xl-btn" onClick={() => setEditing(true)}>Edit layout</button>}
      </div>
      <A4Paper title="Balance Sheet" wide={periods.length > 2} subtitle={`As at ${longDate(dateTo)}`}>
        {editing ? (
          <LayoutEditor sections={BS_SECTIONS} groups={groups} names={names}
            onSave={async next => { await layout.save(next); setEditing(false); }}
            onReset={async () => { await layout.save(null); setEditing(false); }}
            onCancel={() => setEditing(false)} />
        ) : (
          <Statement columns={columns}>
            <Section title="Assets" />
            <Blocks blocks={blocks('asset')} open={open} />
            <Total label="Total Assets" values={sheet.totals.asset} indent={0} />
            <Section title="Liabilities" />
            <Blocks blocks={blocks('liability')} open={open} />
            <Total label="Total Liabilities" values={sheet.totals.liability} indent={0} />
            <Total label="Net Assets" values={sheet.netAssets} indent={0} grand />
            <Section title="Equity" />
            <Blocks blocks={blocks('equity')} open={open} />
            <Line label="Current Year Earnings" values={sheet.earnings} />
            <Line label="Retained Earnings" values={sheet.retained} />
            <Total label="Total Equity" values={sheet.netAssets} indent={0} />
          </Statement>
        )}
      </A4Paper>
      {drill && <DrillPanel cat={drill.cat} txns={txns} dateFrom={drill.from} dateTo={drill.to} onClose={() => setDrill(null)} />}
    </div>
  );
}
