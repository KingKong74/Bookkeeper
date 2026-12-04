/**
 * views/Reports/TrialBalance.jsx
 * Trial Balance from the journals (transactions as a fallback). The range shows Debit and
 * Credit; each comparison period is one column, debits positive and credits negative.
 * Every figure opens the transactions behind it.
 */
import { useMemo, useState } from 'react';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { useApp } from '../../context/AppContext';
import { BalanceAlert } from '../../components/ui/index';
import { fmt, filterByDateRange, buildTBFromJournals, isTBBalanced } from '../../utils/helpers';
import { A4Paper } from './reportComponents';
import { DrillPanel } from './DrillPanel';
import { ReportControls, Statement, Line, Total } from './ReportTable';
import { buildPeriods, accountName, rangeText } from './reportPeriods';
import { includeUnpostedAllocations } from './reportHelpers';

const TYPE_ORDER = ['asset', 'liability', 'equity', 'income', 'expense'];

export function TrialBalance() {
  const { txns, catMap, dateFrom, dateTo, journals, accounts } = useApp();
  const [drill, setDrill] = useState(null);
  const [compare, setCompare] = useLocalStorage('ledger.TrialBalance.compare', 'none');
  const [codes, setCodes] = useLocalStorage('ledger.TrialBalance.codes', true);
  const accountMap = useMemo(() => Object.fromEntries((accounts || []).map(a => [a.id, a])), [accounts]);
  const reportJournals = useMemo(() => includeUnpostedAllocations(journals, txns, catMap, accountMap), [journals, txns, catMap, accountMap]);
  const hasJournals = reportJournals.some(j => (j.journal_lines || j.lines || []).length > 0);
  const periods = useMemo(() => buildPeriods(dateFrom, dateTo, compare), [dateFrom, dateTo, compare]);

  const { rows, balanced, totals } = useMemo(() => {
    function fromTxns(from, to) {
      const map = {};
      for (const t of filterByDateRange(txns, from, to)) {
        const cat = catMap[t.cat];
        if (!cat) continue;
        const key = `cat:${cat.id}`;
        if (!map[key]) map[key] = { key, label: cat.l, type: cat.t, cat_id: cat.id, code: cat.code, dr: 0, cr: 0 };
        if ((t.amt || 0) > 0) map[key].cr += t.amt; else map[key].dr += Math.abs(t.amt || 0);
      }
      return Object.values(map).map(a => ({ ...a, net: a.cr - a.dr }));
    }
    const perPeriod = periods.map(p => (hasJournals ? buildTBFromJournals(reportJournals, p.from, p.to, catMap, accountMap) : fromTxns(p.from, p.to)));
    // Bank accounts set up by hand, with no journal activity in the range, show their opening balance (as before).
    const active = new Set(perPeriod[0].map(r => r.key));
    for (const a of accounts || []) {
      const ob = parseFloat(a.opening_balance) || 0;
      if (!a.opening_date || !ob || active.has(`bank:${a.id}`)) continue;
      const owed = a.type === 'credit_card' || a.type === 'loan';
      const key = `opening:${a.id}`;
      perPeriod[0].push({ key, label: `${a.name} (opening)`, type: owed ? 'liability' : 'asset', dr: owed ? 0 : ob, cr: owed ? ob : 0, net: owed ? ob : -ob });
    }
    const byKey = new Map();
    perPeriod.forEach((list, i) => {
      for (const row of list) {
        if (!byKey.has(row.key)) byKey.set(row.key, { ...row, nets: periods.map(() => 0) });
        byKey.get(row.key).nets[i] += row.net;
      }
    });
    const list = [...byKey.values()].filter(r => r.nets.some(n => Math.abs(n) > 0.005)).map(r => {
      const cat = r.cat_id ? catMap[r.cat_id] : null;
      const name = cat ? accountName(cat, catMap) : r.label;
      const current = r.nets[0];
      return {
        ...r, cat, name,
        label: codes && cat?.code ? `${cat.code}  ${name}` : name,
        // Debit, Credit, then each comparison as debit-positive.
        values: [current < -0.005 ? -current : 0, current > 0.005 ? current : 0, ...r.nets.slice(1).map(n => -n)],
      };
    }).sort((a, b) => {
      const ta = TYPE_ORDER.indexOf(a.type), tb = TYPE_ORDER.indexOf(b.type);
      if (ta !== tb) return (ta < 0 ? 99 : ta) - (tb < 0 ? 99 : tb);
      return String(a.cat?.code ?? '9999').localeCompare(String(b.cat?.code ?? '9999'), undefined, { numeric: true }) || a.name.localeCompare(b.name);
    });
    const sumAt = i => list.reduce((s, r) => s + r.values[i], 0);
    const t = list.length ? list[0].values.map((_, i) => sumAt(i)) : periods.map(() => 0).concat(0);
    return { rows: list, totals: t, balanced: isTBBalanced(perPeriod[0].filter(r => !r.synthetic)) };
  }, [periods, hasJournals, reportJournals, txns, catMap, accountMap, accounts, codes]);

  const open = row => index => {
    if (row.key.startsWith('opening:')) return;
    const period = periods[index < 2 ? 0 : index - 1];
    const bankId = row.key.startsWith('bank:') ? row.key.slice(5) : null;
    const bank = bankId ? accountMap[bankId] : null;
    const cat = bank
      ? { id: bank.id, l: bank.name, col: bank.colour || '#185FA5', ac: bank.type, t: row.type, _isBankDrill: true }
      : row.cat;
    if (cat) setDrill({ cat, from: period.from, to: period.to });
  };
  const columns = [
    { label: 'Debit', title: rangeText(dateFrom, dateTo) },
    { label: 'Credit', title: rangeText(dateFrom, dateTo) },
    ...periods.slice(1).map(p => ({ label: p.label, title: `${rangeText(p.from, p.to)}. Debits positive, credits negative.` })),
  ];
  const [debits, credits] = totals;

  return (
    <div>
      <ReportControls key={`${dateFrom}|${dateTo}|${compare}`} compare={compare} onCompare={setCompare}
        more={[{ id: 'codes', label: 'Show account codes', checked: codes, onChange: setCodes }]} />
      {hasJournals
        ? <BalanceAlert balanced={balanced} okText="Trial balance is balanced: debits equal credits." warnText={`Trial balance is out by ${fmt(Math.abs(debits - credits))}.`} />
        : <div className="xr-hint">Categorise transactions to generate journal entries. Until then this shows transaction totals.</div>}
      <A4Paper title="Trial Balance" wide={periods.length > 2} subtitle={`For the period ${rangeText(dateFrom, dateTo)}`}>
        <Statement columns={columns} labelHeader="Account" fit={periods.length <= 2}>
          {rows.length === 0 && <div className="xr-note">No categorised transactions in this period.</div>}
          {rows.map(row => <Line key={row.key} label={row.label} values={row.values} open={open(row)} indent={0} />)}
          {rows.length > 0 && <Total label="Total" values={totals} indent={0} grand />}
          {periods.length > 1 && <div className="xr-note">Comparison columns show debits as positive and credits as negative (in brackets).</div>}
        </Statement>
      </A4Paper>
      {drill && <DrillPanel cat={drill.cat} txns={txns} dateFrom={drill.from} dateTo={drill.to} onClose={() => setDrill(null)} />}
    </div>
  );
}
