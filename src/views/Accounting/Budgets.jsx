/**
 * views/Accounting/Budgets.jsx
 * Budget targets (per week, fortnight, month, quarter or year) vs actual spend per expense account.
 */
import React from 'react';
import { useApp } from '../../context/AppContext';
import { upsertBudget } from '../../lib/supabase';
import { fmt, fmtSigned, filterByDateRange, currentFYStart } from '../../utils/helpers';
import { budgetMonths } from '../dashboardData';
import { FREQUENCIES, budgetEntries, toMonthly } from './budgetFrequency';
import { MetricCard } from '../../components/ui/index';
import { PeriodBar } from '../../components/ui/PeriodBar';

// Budgets are stored per financial year (integer fy_start, as loaded by AppContext) as an
// amount per frequency plus its monthly equivalent; the page scales them to the selected period.
const same = (x = {}, y = {}) => (x.amount || 0) === (y.amount || 0) && (x.frequency || 'monthly') === (y.frequency || 'monthly');

export function Budgets() {
  const { txns, cats, catMap, budgets, setBudgets, org, dateFrom, dateTo, toast } = useApp();
  const [saving, setSaving] = React.useState(false);
  const saved = React.useMemo(() => budgetEntries(budgets), [budgets]);
  const [localBudgets, setLocalBudgets] = React.useState(saved);
  React.useEffect(() => { setLocalBudgets(saved); }, [saved]);
  const months = dateFrom && dateTo ? budgetMonths(dateFrom, dateTo) : 1;
  // Net spend per expense account: refunds into an expense account reduce it.
  const actuals = {};
  filterByDateRange(txns, dateFrom, dateTo).forEach(t => {
    if (t.pending_import || !Number.isFinite(t.amt) || catMap[t.cat]?.t !== 'expense') return;
    actuals[t.cat] = (actuals[t.cat] || 0) - t.amt;
  });
  const expenseCats = cats.filter(c => c.t === 'expense');
  const entry = id => localBudgets[id] || { amount: 0, frequency: 'monthly' };
  const budgetFor = id => toMonthly(entry(id).amount, entry(id).frequency) * months;
  const totalBudget = expenseCats.reduce((s, c) => s + budgetFor(c.id), 0);
  const totalActual = expenseCats.reduce((s, c) => s + (actuals[c.id] || 0), 0);
  const changed = Object.keys({ ...saved, ...localBudgets }).filter(id => !same(saved[id], localBudgets[id]));
  function updateBudget(id, patch) {
    setLocalBudgets(prev => ({ ...prev, [id]: { ...entry(id), ...patch } }));
  }
  async function saveBudgets() {
    setSaving(true);
    try {
      const fyStart = currentFYStart();
      // Upsert every changed budget, zeros included, so a cleared budget stays cleared.
      const rows = await Promise.all(changed.map(id => {
        const { amount, frequency } = entry(id);
        return upsertBudget(org.id, id, fyStart, toMonthly(amount, frequency), amount || 0, frequency);
      }));
      const byId = new Map((Array.isArray(budgets) ? budgets : []).map(b => [b.category_id, b]));
      rows.forEach(r => byId.set(r.category_id, r));
      setBudgets([...byId.values()]);
      toast('Budgets saved.');
    } catch (e) { toast('Error saving budgets: ' + e.message); }
    finally { setSaving(false); }
  }
  return (
    <div>
      <PeriodBar/>
      <div className="metrics">
        <MetricCard label="Budgeted" value={fmt(totalBudget)} valueClass="va"/>
        <MetricCard label="Actual"   value={fmt(totalActual)} valueClass="vn"/>
        <MetricCard label="Variance" value={fmtSigned(totalBudget-totalActual)} valueClass={totalBudget>=totalActual?'vp':'vn'}/>
        <MetricCard label="Used"     value={`${totalBudget>0?Math.round(totalActual/totalBudget*100):0}%`} valueClass="va"/>
      </div>
      <div className="card">
        <div className="ch"><h3>Budget vs actual</h3><span className="dash-meta" style={{ marginLeft:8, fontSize:11, color:'var(--stone)' }}>Budget column is for the selected period ({+months.toFixed(2)} months)</span><div className="ch-r"><button className="btn btn-a btn-sm" onClick={saveBudgets} disabled={saving||changed.length===0}>{saving?'Saving…':'Save budgets'}</button></div></div>
        <div style={{ display:'grid', gridTemplateColumns:'1fr 190px 90px 80px 55px', borderBottom:'0.5px solid var(--bd)' }}>
          {['Account','Target','Budget','Actual','Used'].map(h=><span key={h} style={{ fontSize:10, fontWeight:500, color:'var(--stone)', textTransform:'uppercase', letterSpacing:'0.05em', padding:'6px 10px' }}>{h}</span>)}
        </div>
        {expenseCats.map(c=>{const m=entry(c.id),b=budgetFor(c.id),a=actuals[c.id]||0,pct=b>0?Math.round(a/b*100):0,over=a>b;return(
          <div key={c.id} style={{ display:'grid', gridTemplateColumns:'1fr 190px 90px 80px 55px', borderBottom:'0.5px solid var(--bd)', alignItems:'center' }}>
            <span style={{ padding:'7px 10px', display:'flex', flexDirection:'column', gap:3 }}>
              <span style={{ display:'flex', alignItems:'center', gap:6 }}><span className="cdot" style={{ background:c.col }}/>{c.l}</span>
              <div style={{ height:4, background:'var(--sand3)', borderRadius:2, width:'90%' }}><div style={{ height:4, borderRadius:2, background:over?'var(--rd)':c.col, width:`${Math.min(pct,100)}%` }}/></div>
            </span>
            <span style={{ padding:'7px 10px', display:'flex', gap:6, justifyContent:'flex-end', alignItems:'center' }}>
              <input type="number" min="0" step="any" aria-label={`${c.l} budget amount`} value={m.amount||''} placeholder="0" onChange={e=>updateBudget(c.id,{amount:Math.max(0,parseFloat(e.target.value)||0)})} style={{ width:76, padding:'3px 6px', fontSize:12, border:'0.5px solid var(--bd2)', borderRadius:'var(--rr)', background:'var(--bg-card)', textAlign:'right', fontFamily:'var(--font-sans)' }}/>
              <select aria-label={`${c.l} budget frequency`} value={m.frequency} onChange={e=>updateBudget(c.id,{frequency:e.target.value})} style={{ padding:'3px 4px', fontSize:12, border:'0.5px solid var(--bd2)', borderRadius:'var(--rr)', background:'var(--bg-card)', fontFamily:'var(--font-sans)' }}>
                {FREQUENCIES.map(f=><option key={f.key} value={f.key}>per {f.label}</option>)}
              </select>
            </span>
            <span style={{ padding:'7px 10px', textAlign:'right', fontSize:12, fontVariantNumeric:'tabular-nums', color:'var(--stone)' }}>{b>0?fmt(b):'—'}</span>
            <span style={{ padding:'7px 10px', textAlign:'right', fontSize:12, fontVariantNumeric:'tabular-nums' }} className={over?'vn':''}>{a!==0?fmt(a):'—'}</span>
            <span style={{ padding:'7px 10px', textAlign:'right', fontSize:12, fontWeight:500, color:pct>100?'var(--rd)':pct>80?'var(--a)':'var(--gn)' }}>{b>0?`${pct}%`:'—'}</span>
          </div>
        );})}
      </div>
    </div>
  );
}
