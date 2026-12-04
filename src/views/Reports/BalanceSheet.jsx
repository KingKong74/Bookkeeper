/**
 * views/Reports/BalanceSheet.jsx
 * Balance Sheet, laid out like a Xero statement: Assets (Current, Fixed, Non-current),
 * Liabilities (Current, Non-current), Net Assets, Equity (with Current Year Earnings and
 * Retained Earnings). One column per "as at" date: the end of the range, then any comparisons.
 * Every account figure opens the transactions behind it.
 */
import { useMemo, useState } from 'react';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useApp } from '../../context/AppContext';
import { buildBSFromJournals, buildPLFromJournals, filterByDateRange } from '../../utils/helpers';
import { A4Paper } from './reportComponents';
import { DrillPanel } from './DrillPanel';
import { ReportControls, Statement, Section, Line, Total } from './ReportTable';
import { buildPeriods, bsSection, BS_SECTIONS, accountName, longDate, fyStartOf } from './reportPeriods';
import { includeUnpostedAllocations } from './reportHelpers';

const BEGINNING = '2000-01-01';
const ASSETS = ['asset-current', 'asset-fixed', 'asset-noncurrent'];
const LIABILITIES = ['liability-current', 'liability-noncurrent'];

export function BalanceSheet() {
  const { txns, catMap, dateFrom, dateTo, journals, accounts } = useApp();
  const [drill, setDrill] = useState(null);
  const [compare, setCompare] = useLocalStorage('ledger.BalanceSheet.compare', 'none');
  const [showZero, setShowZero] = useLocalStorage('ledger.BalanceSheet.showZero', false);
  const [codes, setCodes] = useLocalStorage('ledger.BalanceSheet.codes', false);
  const accountMap = useMemo(() => Object.fromEntries((accounts || []).map(a => [a.id, a])), [accounts]);
  const reportJournals = useMemo(() => includeUnpostedAllocations(journals, txns, catMap, accountMap), [journals, txns, catMap, accountMap]);
  const hasJournals = reportJournals.some(j => (j.journal_lines || j.lines || []).some(l => l.category_id));
  const periods = useMemo(() => buildPeriods(dateFrom, dateTo, compare), [dateFrom, dateTo, compare]);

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
    const rows = Object.fromEntries([...ASSETS, ...LIABILITIES, 'equity'].map(k => [k, []]));
    for (const key of keys) {
      const meta = columns.find(c => c.meta[key])?.meta[key];
      const values = columns.map(c => c.values[key] || 0);
      const zero = values.every(v => Math.abs(v) < 0.005);
      if (zero && !(showZero && meta.bank)) continue;
      const section = meta.bank ? bsSection(meta.line) : bsSection(meta.cat);
      const name = meta.bank ? meta.bank.name : accountName(meta.cat, catMap);
      const code = meta.cat?.code;
      rows[section].push({ key, meta, values, sortKey: name.toLowerCase(), label: codes && code ? `${code}  ${name}` : name });
    }
    for (const list of Object.values(rows)) list.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

    const sum = list => periods.map((_, i) => list.reduce((s, row) => s + row.values[i], 0));
    const sectionTotals = Object.fromEntries(Object.entries(rows).map(([k, list]) => [k, sum(list)]));
    const add = ks => periods.map((_, i) => ks.reduce((s, k) => s + sectionTotals[k][i], 0));
    const totalAssets = add(ASSETS);
    const totalLiabilities = add(LIABILITIES);
    const netAssets = periods.map((_, i) => totalAssets[i] - totalLiabilities[i]);
    const earnings = columns.map(c => c.earnings);
    const retained = periods.map((_, i) => netAssets[i] - sectionTotals.equity[i] - earnings[i]);
    return { rows, sectionTotals, totalAssets, totalLiabilities, netAssets, earnings, retained };
  }, [periods, accounts, txns, reportJournals, catMap, accountMap, hasJournals, showZero, codes]);

  const open = row => index => {
    const asAt = periods[index].to;
    const cat = row.meta.bank
      ? { id: row.meta.bank.id, l: row.meta.bank.name, col: row.meta.bank.colour || '#185FA5', ac: row.meta.bank.type, t: bsSection(row.meta.line).startsWith('asset') ? 'asset' : 'liability', _isBankDrill: true }
      : row.meta.cat;
    setDrill({ cat, from: BEGINNING, to: asAt });
  };
  const columns = periods.map(p => ({ label: longDate(p.to), title: `As at ${longDate(p.to)}` }));

  function group(keys, title, totalLabel) {
    const present = keys.filter(k => sheet.rows[k].length);
    return (
      <>
        <Section title={title} />
        {present.map(k => (
          <div key={k} role="rowgroup">
            <Section title={BS_SECTIONS[k]} level={2} />
            {sheet.rows[k].map(row => <Line key={row.key} label={row.label} values={row.values} open={open(row)} indent={2} />)}
            <Total label={`Total ${BS_SECTIONS[k]}`} values={sheet.sectionTotals[k]} indent={1} />
          </div>
        ))}
        <Total label={totalLabel} values={title === 'Assets' ? sheet.totalAssets : sheet.totalLiabilities} indent={0} />
      </>
    );
  }

  return (
    <div>
      <ReportControls key={`${dateFrom}|${dateTo}|${compare}`} compare={compare} onCompare={setCompare}
        more={[
          { id: 'zero', label: 'Show zero-balance bank accounts', checked: showZero, onChange: setShowZero },
          { id: 'codes', label: 'Show account codes', checked: codes, onChange: setCodes },
        ]} />
      <A4Paper title="Balance Sheet" wide={periods.length > 2} subtitle={`As at ${longDate(dateTo)}`}>
        <Statement columns={columns}>
          {group(ASSETS, 'Assets', 'Total Assets')}
          {group(LIABILITIES, 'Liabilities', 'Total Liabilities')}
          <Total label="Net Assets" values={sheet.netAssets} indent={0} grand />
          <Section title="Equity" />
          {sheet.rows.equity.map(row => <Line key={row.key} label={row.label} values={row.values} open={open(row)} />)}
          <Line label="Current Year Earnings" values={sheet.earnings} />
          <Line label="Retained Earnings" values={sheet.retained} />
          <Total label="Total Equity" values={sheet.netAssets} indent={0} />
        </Statement>
      </A4Paper>
      {drill && <DrillPanel cat={drill.cat} txns={txns} dateFrom={drill.from} dateTo={drill.to} onClose={() => setDrill(null)} />}
    </div>
  );
}
